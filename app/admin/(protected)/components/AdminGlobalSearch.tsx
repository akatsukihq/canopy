"use client";

import type {
  AdminSearchBadgeTone,
  AdminSearchGroup,
  AdminSearchItem,
  AdminSearchItemKind,
  AdminSearchResponse,
  AdminSearchScope,
  AdminSearchScopeCount,
  AdminSearchScopeOption,
} from "@/lib/admin/search.ts";
import { Button, Caption, ContentState, Input, Muted, Small, StatusBadge, Strong } from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import {
  ArrowRight,
  Bot,
  FileText,
  Flag,
  FolderOpen,
  History,
  LayoutDashboard,
  Link2,
  Newspaper,
  PlusCircle,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  Tag,
  Users,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { LoaderCircle as LoadingGlyph, Search as SearchGlyph } from "lucide";
import { MorphIcon } from "morphicons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { Dialog } from "radix-ui";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

const RECENT_SEARCHES_KEY = "canopy.admin.recent-searches";
const RECENT_ITEMS_KEY = "canopy.admin.recent-items";
const MAX_RECENT_SEARCHES = 5;
const MAX_RECENT_ITEMS = 5;
const SEARCH_DEBOUNCE_MS = 200;
const MOTION_EASE = [0.22, 1, 0.36, 1] as const;

const VALID_ITEM_KINDS = new Set<AdminSearchItemKind>([
  "page",
  "action",
  "setting",
  "tool",
  "template",
  "blog-post",
  "blog-category",
  "blog-tag",
  "user",
  "role",
  "agent",
  "skill",
  "mcp-server",
  "ai-tool",
  "ai-connection",
  "feature",
  "audit-shortcut",
]);

type FetchState = "idle" | "loading" | "ready" | "error";

type RecentAdminItem = Pick<AdminSearchItem, "id" | "kind" | "title" | "subtitle" | "href">;

type DisplayGroup = {
  id: string;
  label: string;
  items: AdminSearchItem[];
  hasMore?: boolean;
  viewAllHref?: string;
  isRecent?: boolean;
};

function isSafeHref(href: string): boolean {
  return href.startsWith("/") || href.startsWith("https://") || href.startsWith("http://");
}

function readRecentSearches(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const recent: string[] = [];
    for (const entry of raw) {
      if (typeof entry !== "string") continue;
      const trimmed = entry.trim();
      if (!trimmed || trimmed.length > 120) continue;
      const lower = trimmed.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      recent.push(trimmed);
      if (recent.length === MAX_RECENT_SEARCHES) break;
    }
    return recent;
  } catch {
    return [];
  }
}

function saveRecentSearch(term: string): string[] {
  const trimmed = term.trim().slice(0, 120);
  if (!trimmed) return readRecentSearches();
  const next = [
    trimmed,
    ...readRecentSearches().filter((entry) => entry.toLowerCase() !== trimmed.toLowerCase()),
  ].slice(0, MAX_RECENT_SEARCHES);
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
  return next;
}

function readRecentItems(): RecentAdminItem[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_ITEMS_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const items: RecentAdminItem[] = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const candidate = entry as Record<string, unknown>;
      if (
        typeof candidate.id !== "string" ||
        typeof candidate.kind !== "string" ||
        !VALID_ITEM_KINDS.has(candidate.kind as AdminSearchItemKind) ||
        typeof candidate.title !== "string" ||
        !candidate.title.trim() ||
        typeof candidate.href !== "string" ||
        !isSafeHref(candidate.href)
      ) {
        continue;
      }
      if (seen.has(candidate.href)) continue;
      seen.add(candidate.href);
      items.push({
        id: candidate.id,
        kind: candidate.kind as AdminSearchItemKind,
        title: candidate.title.slice(0, 160),
        subtitle: typeof candidate.subtitle === "string" ? candidate.subtitle.slice(0, 200) : undefined,
        href: candidate.href,
      });
      if (items.length === MAX_RECENT_ITEMS) break;
    }
    return items;
  } catch {
    return [];
  }
}

function saveRecentItem(item: AdminSearchItem): RecentAdminItem[] {
  if (item.kind === "audit-shortcut" || !isSafeHref(item.href)) return readRecentItems();
  const entry: RecentAdminItem = {
    id: item.id,
    kind: item.kind,
    title: item.title.slice(0, 160),
    subtitle: item.subtitle?.slice(0, 200),
    href: item.href,
  };
  const next = [entry, ...readRecentItems().filter((existing) => existing.href !== entry.href)].slice(
    0,
    MAX_RECENT_ITEMS,
  );
  try {
    localStorage.setItem(RECENT_ITEMS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
  return next;
}

function isProtectedEditorTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('[contenteditable="true"], .cm-editor'));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightMatch({ text, query, subtle = false }: { text: string; query: string; subtle?: boolean }) {
  const trimmed = query.trim();
  if (!trimmed) return <>{text}</>;

  const tokens = [
    trimmed,
    ...trimmed
      .split(/\s+/)
      .filter((token) => token.length >= 2)
      .sort((a, b) => b.length - a.length),
  ];
  const uniqueTokens = [...new Set(tokens.map((t) => t.toLowerCase()))].map(escapeRegExp);
  if (!uniqueTokens.length) return <>{text}</>;

  const regex = new RegExp(`(${uniqueTokens.join("|")})`, "gi");
  const parts = text.split(regex);
  if (parts.length <= 1) return <>{text}</>;

  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <mark
            key={index}
            className={cn(
              "bg-transparent p-0",
              subtle ? "font-semibold text-foreground" : "font-semibold text-primary",
            )}
          >
            {part}
          </mark>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}

function iconForKind(kind: AdminSearchItemKind): LucideIcon {
  switch (kind) {
    case "page":
      return LayoutDashboard;
    case "action":
      return PlusCircle;
    case "setting":
      return Settings;
    case "tool":
      return Wrench;
    case "template":
      return FileText;
    case "blog-post":
      return Newspaper;
    case "blog-category":
      return FolderOpen;
    case "blog-tag":
      return Tag;
    case "user":
      return Users;
    case "role":
      return ShieldCheck;
    case "agent":
      return Bot;
    case "skill":
      return Sparkles;
    case "mcp-server":
      return Server;
    case "ai-tool":
      return Wrench;
    case "ai-connection":
      return Link2;
    case "feature":
      return Flag;
    case "audit-shortcut":
      return History;
  }
}

function statusVariantForTone(tone?: AdminSearchBadgeTone): "success" | "warning" | "danger" | "archived" | null {
  switch (tone) {
    case "positive":
      return "success";
    case "warning":
      return "warning";
    case "danger":
      return "danger";
    case "muted":
      return "archived";
    default:
      return null;
  }
}

export function AdminGlobalSearch() {
  const [open, setOpen] = useState(false);
  const [shortcut, setShortcut] = useState("⌘K");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [scope, setScope] = useState<AdminSearchScope>("all");
  const [availableScopes, setAvailableScopes] = useState<AdminSearchScopeOption[]>([
    { id: "all", label: "All" },
    { id: "pages", label: "Pages & Actions" },
  ]);
  const [groups, setGroups] = useState<AdminSearchGroup[]>([]);
  const [scopeCountsState, setScopeCountsState] = useState<{
    query: string;
    counts: Partial<Record<AdminSearchScope, AdminSearchScopeCount>>;
  }>({ query: "", counts: {} });
  const [resultMeta, setResultMeta] = useState<{ query: string; scope: AdminSearchScope }>({
    query: "",
    scope: "all",
  });
  const [searchState, setSearchState] = useState<FetchState>("idle");
  const [suggestions, setSuggestions] = useState<AdminSearchGroup[]>([]);
  const [suggestionsState, setSuggestionsState] = useState<FetchState>("idle");
  const [retryCount, setRetryCount] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [recentItems, setRecentItems] = useState<RecentAdminItem[]>([]);

  const suggestionsCacheRef = useRef<Partial<Record<AdminSearchScope, AdminSearchResponse>>>({});
  const triggerRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Map<number, HTMLAnchorElement>>(new Map());
  const restoreFocusOnCloseRef = useRef(true);

  const listboxId = useId();
  const hintsId = `${listboxId}-hints`;
  const reducedMotion = useReducedMotion();
  const dialogTransition = reducedMotion ? { duration: 0 } : { duration: 0.2, ease: MOTION_EASE };
  const exitTransition = reducedMotion ? { duration: 0 } : { duration: 0.14, ease: MOTION_EASE };
  const indicatorTransition = reducedMotion
    ? { duration: 0 }
    : { type: "spring" as const, stiffness: 520, damping: 38, mass: 0.7 };
  const rowHighlightTransition = reducedMotion ? { duration: 0 } : { duration: 0.13, ease: MOTION_EASE };

  const trimmedQuery = query.trim();
  const hasQuery = trimmedQuery.length > 0;
  const resultsCurrent = resultMeta.query === trimmedQuery && resultMeta.scope === scope;
  const isSearching = hasQuery && (!resultsCurrent || searchState === "loading" || searchState === "idle");

  const visibleGroups: DisplayGroup[] = useMemo(() => {
    if (hasQuery) {
      return resultsCurrent && searchState === "ready" ? groups : [];
    }
    const emptyStateGroups: DisplayGroup[] = [];
    if (scope === "all" && recentItems.length > 0) {
      emptyStateGroups.push({
        id: "recent-items",
        label: "Recently opened",
        isRecent: true,
        items: recentItems.map((item) => ({
          ...item,
          id: `recent:${item.id}`,
        })),
      });
    }
    if (suggestionsState === "ready") {
      for (const group of suggestions) {
        emptyStateGroups.push(group);
      }
    }
    return emptyStateGroups;
  }, [groups, hasQuery, recentItems, resultsCurrent, scope, searchState, suggestions, suggestionsState]);

  const flattenedItems = useMemo(() => {
    const items: AdminSearchItem[] = [];
    for (const group of visibleGroups) {
      for (const item of group.items) items.push(item);
    }
    return items;
  }, [visibleGroups]);

  const selectedIndex = flattenedItems.length ? Math.min(activeIndex, flattenedItems.length - 1) : -1;
  const optionId = (index: number) => `${listboxId}-option-${index}`;
  const activeScopeCounts = hasQuery && scopeCountsState.query === trimmedQuery ? scopeCountsState.counts : null;

  const openDialog = useCallback((trigger?: HTMLElement | null) => {
    returnFocusRef.current =
      trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : triggerRef.current);
    restoreFocusOnCloseRef.current = true;
    setRecentSearches(readRecentSearches());
    setRecentItems(readRecentItems());
    setOpen(true);
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  }, []);

  const closeDialog = useCallback((restoreFocus = true) => {
    restoreFocusOnCloseRef.current = restoreFocus;
    setOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        const target = returnFocusRef.current?.isConnected ? returnFocusRef.current : triggerRef.current;
        target?.focus({ preventScroll: true });
      });
    }
  }, []);

  useEffect(() => {
    setShortcut(/Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘K" : "Ctrl K");

    function handleGlobalKeyDown(event: KeyboardEvent) {
      if (
        event.key.toLowerCase() !== "k" ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.repeat ||
        event.defaultPrevented ||
        isProtectedEditorTarget(event.target)
      ) {
        return;
      }
      event.preventDefault();
      if (open) {
        inputRef.current?.focus({ preventScroll: true });
      } else {
        openDialog();
      }
    }

    document.addEventListener("keydown", handleGlobalKeyDown);
    return () => document.removeEventListener("keydown", handleGlobalKeyDown);
  }, [open, openDialog]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  useEffect(() => {
    if (!open || hasQuery) return;
    const cached = suggestionsCacheRef.current[scope];
    if (cached) {
      setAvailableScopes(cached.availableScopes);
      setSuggestions(cached.groups);
      setSuggestionsState("ready");
      return;
    }

    const controller = new AbortController();
    setSuggestionsState("loading");
    const params = new URLSearchParams({ suggestions: "1", scope });
    fetch(`/api/admin/search?${params}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Suggestions unavailable");
        return (await response.json()) as AdminSearchResponse;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        suggestionsCacheRef.current[scope] = data;
        setAvailableScopes(data.availableScopes);
        setSuggestions(data.groups);
        setSuggestionsState("ready");
        setActiveIndex(0);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSuggestionsState("error");
      });

    return () => controller.abort();
  }, [hasQuery, open, retryCount, scope]);

  useEffect(() => {
    const normalized = debouncedQuery.trim();
    if (!open || !normalized || trimmedQuery !== normalized) return;

    const controller = new AbortController();
    setSearchState("loading");
    setResultMeta({ query: normalized, scope });

    const params = new URLSearchParams({ q: normalized, scope });
    fetch(`/api/admin/search?${params}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Search request failed");
        return (await response.json()) as AdminSearchResponse;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        setAvailableScopes(data.availableScopes);
        setGroups(data.groups);
        if (data.scopeCounts) {
          setScopeCountsState((previous) => {
            if (scope === "all" || previous.query !== normalized) {
              return { query: normalized, counts: data.scopeCounts ?? {} };
            }
            return { query: normalized, counts: { ...previous.counts, ...data.scopeCounts } };
          });
        }
        setActiveIndex(0);
        setSearchState("ready");
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setGroups([]);
        setSearchState("error");
      });

    return () => controller.abort();
  }, [debouncedQuery, open, retryCount, scope, trimmedQuery]);

  useEffect(() => {
    if (selectedIndex < 0) return;
    const activeEl = optionRefs.current.get(selectedIndex);
    const scrollEl = scrollRef.current;
    if (!activeEl || !scrollEl) return;
    const itemBounds = activeEl.getBoundingClientRect();
    const scrollBounds = scrollEl.getBoundingClientRect();
    if (itemBounds.top < scrollBounds.top) {
      scrollEl.scrollTop -= scrollBounds.top - itemBounds.top;
    } else if (itemBounds.bottom > scrollBounds.bottom) {
      scrollEl.scrollTop += itemBounds.bottom - scrollBounds.bottom;
    }
  }, [selectedIndex, visibleGroups]);

  function handleSelectItem(item?: AdminSearchItem) {
    if (trimmedQuery) {
      setRecentSearches(saveRecentSearch(trimmedQuery));
    }
    if (item) {
      const normalizedItem = item.id.startsWith("recent:") ? { ...item, id: item.id.slice("recent:".length) } : item;
      setRecentItems(saveRecentItem(normalizedItem));
    }
    closeDialog(false);
  }

  function handleClearRecentItems() {
    try {
      localStorage.removeItem(RECENT_ITEMS_KEY);
    } catch {
      // Ignore storage errors.
    }
    setRecentItems([]);
    setActiveIndex(0);
    inputRef.current?.focus({ preventScroll: true });
  }

  function handleRemoveRecentSearch(term: string) {
    const remaining = recentSearches.filter((entry) => entry !== term);
    try {
      if (remaining.length) localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(remaining));
      else localStorage.removeItem(RECENT_SEARCHES_KEY);
    } catch {
      return;
    }
    setRecentSearches(remaining);
    inputRef.current?.focus({ preventScroll: true });
  }

  function handleDialogKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      selectedIndex < 0
    ) {
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(
        (selectedIndex + (event.key === "ArrowDown" ? 1 : -1) + flattenedItems.length) % flattenedItems.length,
      );
      inputRef.current?.focus({ preventScroll: true });
    } else if (event.key === "Enter" && event.target === inputRef.current) {
      event.preventDefault();
      optionRefs.current.get(selectedIndex)?.click();
    }
  }

  const activeScopeLabel = availableScopes.find((entry) => entry.id === scope)?.label ?? "All";

  const resultsViewKey = isSearching
    ? "loading"
    : (hasQuery && searchState === "error") || (!hasQuery && suggestionsState === "error")
      ? "error"
      : hasQuery && resultsCurrent && searchState === "ready" && visibleGroups.length === 0
        ? `empty:${scope}`
        : hasQuery
          ? `results:${resultMeta.query}:${resultMeta.scope}`
          : `suggestions:${scope}`;

  optionRefs.current.clear();
  let runningIndex = 0;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) openDialog(triggerRef.current);
        else closeDialog(restoreFocusOnCloseRef.current);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label="Search admin"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        className="flex size-9 shrink-0 items-center justify-center gap-2 rounded-full border border-white/15 bg-white/10 text-on-ink-muted outline-none transition-colors hover:bg-white/15 hover:text-on-ink focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-ink sm:h-9 sm:w-56 sm:justify-start sm:px-3 lg:w-72"
        onClick={(event) => {
          if (open) closeDialog();
          else openDialog(event.currentTarget);
        }}
      >
        <Search aria-hidden="true" className="size-4 shrink-0" />
        <span className="hidden min-w-0 flex-1 truncate text-start text-[13px] sm:inline">Search admin…</span>
        <kbd
          aria-hidden="true"
          className="ml-auto hidden h-5 shrink-0 items-center rounded border border-white/15 bg-white/10 px-1.5 font-caption text-[11px] font-medium text-on-ink-muted sm:inline-flex"
        >
          {shortcut}
        </kbd>
      </button>

      <AnimatePresence>
        {open ? (
          <Dialog.Portal forceMount>
            <Dialog.Overlay forceMount asChild>
              <motion.div
                aria-hidden="true"
                initial={reducedMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: exitTransition }}
                transition={dialogTransition}
                className="fixed inset-0 z-[55] bg-black/25 backdrop-blur-sm"
              />
            </Dialog.Overlay>
            <Dialog.Content
              forceMount
              asChild
              aria-describedby={undefined}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                inputRef.current?.focus({ preventScroll: true });
              }}
              onCloseAutoFocus={(event) => event.preventDefault()}
              onEscapeKeyDown={(event) => {
                if (event.isComposing || event.keyCode === 229) event.preventDefault();
              }}
              onKeyDown={handleDialogKeyDown}
            >
              <motion.div
                initial={reducedMotion ? false : { opacity: 0, y: 12, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={
                  reducedMotion
                    ? { opacity: 0, transition: { duration: 0 } }
                    : { opacity: 0, y: 8, scale: 0.985, transition: exitTransition }
                }
                transition={dialogTransition}
                className="fixed inset-x-4 top-[10vh] z-[60] mx-auto flex max-h-[min(76dvh,560px)] w-auto max-w-[680px] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-[0_16px_40px_rgb(17_18_20_/_18%)] outline-none"
              >
                <Dialog.Title className="sr-only">Search admin</Dialog.Title>

                <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3.5">
                  <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
                    <MorphIcon
                      icon={isSearching ? LoadingGlyph : SearchGlyph}
                      reducedMotion="user"
                      size={16}
                      className={cn(
                        "size-4 shrink-0",
                        isSearching ? "animate-spin text-primary motion-reduce:animate-none" : "text-muted-foreground",
                      )}
                    />
                  </span>
                  <Input
                    ref={inputRef}
                    role="combobox"
                    aria-label="Search admin"
                    aria-autocomplete="list"
                    aria-expanded={visibleGroups.length > 0}
                    aria-controls={listboxId}
                    aria-activedescendant={selectedIndex >= 0 ? optionId(selectedIndex) : undefined}
                    aria-describedby={hintsId}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Search tools, users, blog posts, settings, agents…"
                    value={query}
                    onChange={(event) => {
                      setQuery(event.currentTarget.value);
                      setActiveIndex(0);
                    }}
                    className="h-full min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
                  />
                  <AnimatePresence initial={false}>
                    {query ? (
                      <motion.div
                        key="clear-button"
                        initial={reducedMotion ? false : { opacity: 0, scale: 0.85 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                        transition={{ duration: reducedMotion ? 0 : 0.12 }}
                      >
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Clear search"
                          className="rounded-full text-muted-foreground"
                          onClick={() => {
                            setQuery("");
                            setDebouncedQuery("");
                            setGroups([]);
                            setScopeCountsState({ query: "", counts: {} });
                            setSearchState("idle");
                            setActiveIndex(0);
                            inputRef.current?.focus({ preventScroll: true });
                          }}
                        >
                          <X aria-hidden="true" className="size-4" />
                        </Button>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                  <Dialog.Close asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 shrink-0 rounded-full px-2.5 text-xs"
                    >
                      Close
                    </Button>
                  </Dialog.Close>
                </div>

                {availableScopes.length > 1 ? (
                  <div
                    role="group"
                    aria-label="Filter search scope"
                    className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border bg-muted/30 px-3.5 py-2"
                  >
                    {availableScopes.map((entry) => {
                      const active = scope === entry.id;
                      const scopeCount = activeScopeCounts?.[entry.id];
                      const isZeroCount = scopeCount !== undefined && scopeCount.count === 0;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setScope(entry.id);
                            setActiveIndex(0);
                            inputRef.current?.focus({ preventScroll: true });
                          }}
                          className={cn(
                            "relative inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                            active
                              ? "text-primary-foreground"
                              : "border border-border bg-card text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                            !active && isZeroCount && "opacity-50",
                          )}
                        >
                          {active ? (
                            <motion.span
                              aria-hidden="true"
                              layoutId={reducedMotion ? undefined : `${listboxId}-scope-pill`}
                              transition={indicatorTransition}
                              className="absolute inset-0 rounded-full bg-primary"
                            />
                          ) : null}
                          <span className="relative z-10">{entry.label}</span>
                          {scopeCount !== undefined ? (
                            <span
                              className={cn(
                                "relative z-10 tabular-nums text-[11px]",
                                active ? "text-primary-foreground/80" : "text-muted-foreground/80",
                              )}
                            >
                              {scopeCount.count}
                              {scopeCount.hasMore ? "+" : ""}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                <div role="status" className="sr-only">
                  {!hasQuery
                    ? `Showing ${activeScopeLabel} quick jumps.`
                    : isSearching
                      ? "Searching admin."
                      : searchState === "error"
                        ? "Search is temporarily unavailable."
                        : `${flattenedItems.length} ${flattenedItems.length === 1 ? "result" : "results"} in ${activeScopeLabel}.`}
                </div>

                <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                  {!hasQuery && recentSearches.length > 0 ? (
                    <section aria-label="Recent searches" className="border-b border-border px-3.5 py-2.5">
                      <Caption className="mb-1.5 block text-muted-foreground">RECENT SEARCHES</Caption>
                      <div className="flex flex-wrap gap-1.5">
                        {recentSearches.map((term) => (
                          <span
                            key={term}
                            className="inline-flex max-w-full items-center rounded-full border border-border bg-muted/40 text-xs"
                          >
                            <button
                              type="button"
                              className="inline-flex max-w-[200px] items-center gap-1.5 truncate rounded-l-full py-1 pl-2.5 pr-1.5 text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                              onClick={() => {
                                setQuery(term);
                                setActiveIndex(0);
                                inputRef.current?.focus({ preventScroll: true });
                              }}
                            >
                              <History aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
                              <span className="truncate">{term}</span>
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove recent search ${term}`}
                              className="grid size-6 shrink-0 place-items-center rounded-r-full text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                              onClick={() => handleRemoveRecentSearch(term)}
                            >
                              <X aria-hidden="true" className="size-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  <div id={listboxId} role="listbox" aria-label="Admin search results" aria-busy={isSearching}>
                    <motion.div
                      key={resultsViewKey}
                      initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: reducedMotion ? 0 : 0.14, ease: MOTION_EASE }}
                    >
                      {isSearching || (!hasQuery && suggestionsState === "loading" && visibleGroups.length === 0) ? (
                        <div className="divide-y divide-border">
                          <SearchSkeletonRow />
                          <SearchSkeletonRow />
                          <SearchSkeletonRow />
                        </div>
                      ) : (hasQuery && searchState === "error") || (!hasQuery && suggestionsState === "error") ? (
                        <ContentState
                          density="compact"
                          state="error"
                          title="Search is temporarily unavailable"
                          description="We could not reach the search service. Check your connection and try again."
                          headingLevel="h3"
                          className="min-h-40"
                          action={
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setRetryCount((value) => value + 1)}
                            >
                              Retry
                            </Button>
                          }
                        />
                      ) : hasQuery && resultsCurrent && searchState === "ready" && visibleGroups.length === 0 ? (
                        <ContentState
                          density="compact"
                          state="no-results"
                          title={`No matches for "${trimmedQuery}"`}
                          description={
                            scope === "all"
                              ? "Try a different name, slug, email, or setting keyword."
                              : `No results found in ${activeScopeLabel}.`
                          }
                          headingLevel="h3"
                          className="min-h-40"
                          action={
                            scope !== "all" ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setScope("all");
                                  setActiveIndex(0);
                                  inputRef.current?.focus({ preventScroll: true });
                                }}
                              >
                                Search all sections
                              </Button>
                            ) : undefined
                          }
                        />
                      ) : (
                        visibleGroups.map((group) => {
                          const groupHeadingId = `${listboxId}-group-${group.id}`;
                          return (
                            <div
                              key={group.id}
                              role="group"
                              aria-labelledby={groupHeadingId}
                              className="border-b border-border last:border-b-0"
                            >
                              <div className="flex items-center justify-between gap-2 bg-muted/25 px-3.5 py-1.5">
                                <Caption id={groupHeadingId} className="text-muted-foreground">
                                  {group.label.toUpperCase()}
                                </Caption>
                                {group.isRecent ? (
                                  <button
                                    type="button"
                                    onClick={handleClearRecentItems}
                                    className="text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
                                  >
                                    Clear
                                  </button>
                                ) : group.hasMore && group.viewAllHref ? (
                                  <Link
                                    href={group.viewAllHref}
                                    onClick={() => handleSelectItem()}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                                  >
                                    View all
                                    <ArrowRight aria-hidden="true" className="size-3" />
                                  </Link>
                                ) : null}
                              </div>
                              <div className="divide-y divide-border/60">
                                {group.items.map((item) => {
                                  const itemIndex = runningIndex++;
                                  const Icon = iconForKind(item.kind);
                                  const isSelected = itemIndex === selectedIndex;
                                  const statusVariant = item.badge ? statusVariantForTone(item.badgeTone) : null;

                                  return (
                                    <Link
                                      key={item.id}
                                      id={optionId(itemIndex)}
                                      ref={(node) => {
                                        if (node) optionRefs.current.set(itemIndex, node);
                                        else optionRefs.current.delete(itemIndex);
                                      }}
                                      href={item.href}
                                      role="option"
                                      aria-selected={isSelected}
                                      tabIndex={-1}
                                      onPointerMove={() => setActiveIndex(itemIndex)}
                                      onFocus={() => setActiveIndex(itemIndex)}
                                      onClick={() => handleSelectItem(item)}
                                      onAuxClick={(event) => {
                                        if (event.button === 1) handleSelectItem(item);
                                      }}
                                      className={cn(
                                        "relative flex min-h-12 items-center gap-3 px-3.5 py-2 no-underline outline-none transition-colors",
                                        isSelected ? "text-accent-foreground" : "text-foreground",
                                      )}
                                    >
                                      {isSelected ? (
                                        <motion.span
                                          aria-hidden="true"
                                          layoutId={reducedMotion ? undefined : `${listboxId}-active-row`}
                                          transition={rowHighlightTransition}
                                          className="pointer-events-none absolute inset-0 bg-accent"
                                        />
                                      ) : null}
                                      <span
                                        aria-hidden="true"
                                        className={cn(
                                          "relative z-10 grid size-8 shrink-0 place-items-center rounded-md border transition-colors",
                                          isSelected
                                            ? "border-primary/20 bg-card text-primary"
                                            : "border-border/70 bg-muted/50 text-muted-foreground",
                                        )}
                                      >
                                        <Icon className="size-4" />
                                      </span>
                                      <span className="relative z-10 min-w-0 flex-1">
                                        <Strong className="block truncate text-[13px] text-foreground">
                                          <HighlightMatch text={item.title} query={hasQuery ? trimmedQuery : ""} />
                                        </Strong>
                                        {item.subtitle ? (
                                          <Small className="block truncate text-muted-foreground">
                                            <HighlightMatch
                                              text={item.subtitle}
                                              query={hasQuery ? trimmedQuery : ""}
                                              subtle
                                            />
                                          </Small>
                                        ) : null}
                                      </span>
                                      {item.badge ? (
                                        statusVariant ? (
                                          <StatusBadge
                                            variant={statusVariant}
                                            className="relative z-10 min-h-5 shrink-0 px-2 py-0.5 text-[11px] font-medium"
                                          >
                                            {item.badge}
                                          </StatusBadge>
                                        ) : (
                                          <span className="relative z-10 shrink-0 text-[11px] font-medium text-muted-foreground">
                                            {item.badge}
                                          </span>
                                        )
                                      ) : null}
                                      {isSelected ? (
                                        <motion.kbd
                                          aria-hidden="true"
                                          initial={reducedMotion ? false : { opacity: 0, x: -4 }}
                                          animate={{ opacity: 1, x: 0 }}
                                          transition={{ duration: reducedMotion ? 0 : 0.12, ease: MOTION_EASE }}
                                          className="relative z-10 hidden shrink-0 rounded border border-border bg-card px-1.5 py-0.5 font-sans text-[11px] font-medium text-muted-foreground sm:inline-flex"
                                        >
                                          ↵
                                        </motion.kbd>
                                      ) : null}
                                    </Link>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </motion.div>
                  </div>
                </div>

                <div
                  id={hintsId}
                  aria-label="Keyboard shortcuts"
                  className="flex shrink-0 flex-wrap items-center gap-4 border-t border-border bg-muted/20 px-3.5 py-2 text-xs text-muted-foreground [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1 [&_kbd]:rounded [&_kbd]:border [&_kbd]:border-border [&_kbd]:bg-card [&_kbd]:px-1.5 [&_kbd]:py-0.5 [&_kbd]:font-sans [&_kbd]:text-[11px] [&_kbd]:font-medium"
                >
                  {flattenedItems.length > 0 ? (
                    <>
                      <span>
                        <kbd>↑ ↓</kbd> Move
                      </span>
                      <span>
                        <kbd>↵</kbd> Open
                      </span>
                    </>
                  ) : null}
                  <span>
                    <kbd>Esc</kbd> Close
                  </span>
                  {hasQuery && resultsCurrent && searchState === "ready" ? (
                    <Muted className="ml-auto text-xs">
                      {flattenedItems.length} {flattenedItems.length === 1 ? "match" : "matches"}
                    </Muted>
                  ) : null}
                </div>
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        ) : null}
      </AnimatePresence>
    </Dialog.Root>
  );
}

function SearchSkeletonRow() {
  return (
    <div className="flex min-h-12 items-center gap-3 px-3.5 py-2" aria-hidden="true">
      <div className="size-8 shrink-0 animate-pulse rounded-md bg-muted" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="h-3.5 w-40 animate-pulse rounded bg-muted" />
        <div className="h-3 w-56 animate-pulse rounded bg-muted/70" />
      </div>
    </div>
  );
}

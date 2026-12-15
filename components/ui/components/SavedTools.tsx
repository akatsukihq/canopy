"use client";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { localizeHref, unlocalizedPathname, type Locale } from "@/lib/i18n/config";

import { ArrowRight, Bookmark, Braces, Files, LoaderCircle, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Dialog, Popover } from "radix-ui";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AnimatedButtonLabel } from "./AnimatedButtonLabel.tsx";
import { Button } from "./button.tsx";
import { ContentState } from "./ContentState.tsx";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip.tsx";
import { cn } from "../lib/utils.ts";
import { matchBreakpoint } from "../lib/breakpoints.ts";
import { SavedToolsStore, requestSavedTools, STORAGE_KEY, type SavedTool } from "../lib/saved-tools.ts";

const ACTIVE_SAVE_BUTTON_CLASS_NAME =
  "border-primary/35 bg-accent text-primary hover:border-primary/40 hover:bg-accent hover:text-primary active:bg-accent active:text-primary";

const SAVED_TOOLS_FRESHNESS_MS = 60_000;
const TRIGGER_DEDUPE_MS = 2_000;

type SavedContextValue = {
  store: SavedToolsStore;
  state: ReturnType<SavedToolsStore["getSnapshot"]>;
  open: boolean;
  show: (element: HTMLElement) => void;
  registerConsumer: () => () => void;
};
const SavedContext = createContext<SavedContextValue | null>(null);

export function SavedToolsProvider({ children, publicSiteUrl }: { children: ReactNode; publicSiteUrl?: string }) {
  const t = useTranslations("Saved");
  const locale = useLocale() as Locale;
  const siteHref = (path: string, toolLocale: Locale = locale) =>
    publicSiteUrl ? new URL(localizeHref(path, toolLocale), publicSiteUrl).href : localizeHref(path, toolLocale);
  const store = useMemo(
    () =>
      new SavedToolsStore(
        {
          getItem: (key) => window.localStorage.getItem(key),
          setItem: (key, value) => window.localStorage.setItem(key, value),
        },
        (operation) => requestSavedTools(operation, locale),
      ),
    [locale],
  );
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [currentHref, setCurrentHref] = useState("");
  const [removed, setRemoved] = useState<SavedTool | null>(null);
  const [notice, setNotice] = useState("");
  const trigger = useRef<HTMLElement | null>(null);
  const anchorRect = useRef<DOMRect | null>(null);
  const virtualAnchor = useRef({
    getBoundingClientRect: () =>
      trigger.current?.isConnected ? trigger.current.getBoundingClientRect() : (anchorRect.current ?? new DOMRect()),
  });
  const closeButton = useRef<HTMLButtonElement>(null);
  const consumers = useRef(0);
  const openRef = useRef(false);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    if (openRef.current) setOpen(false);
  }, [pathname]);

  const registerConsumer = useCallback(() => {
    consumers.current += 1;
    void store.refreshIfStale(SAVED_TOOLS_FRESHNESS_MS);
    return () => {
      consumers.current = Math.max(0, consumers.current - 1);
    };
  }, [store]);

  useEffect(() => {
    const media = matchBreakpoint({ max: "compact" });
    const adapt = () => {
      setMobile(media.matches);
      setOpen(false);
    };
    adapt();
    const isActive = () => consumers.current > 0 || openRef.current;
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !isActive()) return;
      setRemoved(null);
      setNotice("");
      void store.refresh();
    };
    const storage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      setRemoved(null);
      setNotice("");
      if (isActive()) void store.refresh();
      else store.invalidate();
    };
    media.addEventListener("change", adapt);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("storage", storage);
    return () => {
      media.removeEventListener("change", adapt);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", storage);
      store.invalidate();
    };
  }, [store]);

  const show = useCallback(
    (element: HTMLElement) => {
      if (open) {
        setOpen(false);
        return;
      }
      trigger.current = element;
      anchorRect.current = element.getBoundingClientRect();
      setCurrentHref(
        unlocalizedPathname(window.location.pathname).replace(
          /^(\/(?:devtools|media|pdf|design|paperwork)\/[^/]+)\/[^/]+$/,
          "$1",
        ),
      );
      setRemoved(null);
      setNotice("");
      setOpen(true);
      void store.refreshIfStale(TRIGGER_DEDUPE_MS);
    },
    [open, store],
  );
  const contextValue = useMemo(
    () => ({ store, state, open, show, registerConsumer }),
    [store, state, open, show, registerConsumer],
  );
  function restoreFocus(event: Event) {
    event.preventDefault();
    const target = trigger.current?.isConnected
      ? trigger.current
      : document.querySelector<HTMLElement>("[data-mobile-menu-toggle]");
    target?.focus({ preventScroll: true });
  }
  let body: ReactNode = null;
  if (open) {
    const saved = state.ids.flatMap((id) => {
      const tool = state.tools.find((candidate) => candidate.toolId === id);
      return tool ? [tool] : [];
    });
    const currentTool = state.tools.find((tool) => unlocalizedPathname(tool.href) === currentHref);
    const CurrentToolIcon = currentTool?.href.startsWith("/devtools/") ? Braces : Files;
    const activeRemoved = removed && !state.ids.includes(removed.toolId) ? removed : null;
    body = (
      <TooltipProvider>
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-foreground">{t("title")}</span>
            {state.status === "ready" ? (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                {saved.length}
              </span>
            ) : null}
          </div>
          <Button
            ref={closeButton}
            aria-label={t("close")}
            className="text-muted-foreground"
            onClick={() => setOpen(false)}
            size="icon-xs"
            variant="ghost"
          >
            <X aria-hidden="true" className="size-4" />
          </Button>
        </div>
        {state.error ? (
          state.status === "error" ? (
            <ContentState
              className="py-6"
              density="panel"
              state="error"
              headingLevel="h3"
              title={t("loadFailed")}
              description={t("syncError")}
              announcement="polite"
              action={
                <Button onClick={() => void store.refresh()} size="sm" variant="outline">
                  {t("retry")}
                </Button>
              }
            />
          ) : (
            <div
              role="alert"
              className="border-b border-destructive/20 bg-destructive-soft/50 px-4 py-3 text-xs text-destructive"
            >
              <p className="font-medium">{t("changeError")}</p>
              <Button onClick={() => void store.refresh()} size="xs" variant="outline" className="mt-2">
                {t("retry")}
              </Button>
            </div>
          )
        ) : null}
        {state.status === "loading" ? (
          <p role="status" className="flex items-center justify-center gap-2 px-4 py-8 text-xs text-muted-foreground">
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
            {t("loading")}
          </p>
        ) : null}
        {state.status === "ready" ? (
          <>
            {currentTool && !state.ids.includes(currentTool.toolId) ? (
              <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/40 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="grid size-7 shrink-0 place-items-center rounded-md bg-accent text-primary"
                  >
                    <CurrentToolIcon className="size-3.5" />
                  </span>
                  <div className="min-w-0">
                    <span className="block truncate text-xs font-semibold text-foreground">{currentTool.name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{currentTool.category}</span>
                  </div>
                </div>
                <SaveToolButton className="h-7 shrink-0 px-2.5 text-xs" href={currentTool.href} />
              </div>
            ) : null}
            {saved.length ? (
              <div
                className="max-h-[min(360px,45dvh)] space-y-0.5 overflow-y-auto overscroll-contain p-1.5"
                aria-label={t("listLabel")}
              >
                {saved.map((tool) => {
                  const Icon = tool.href.startsWith("/devtools/") ? Braces : Files;
                  return (
                    <div
                      key={tool.toolId}
                      className="group/saved-row flex items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-muted/60"
                    >
                      <a
                        href={siteHref(tool.href, tool.locale)}
                        onClick={() => setOpen(false)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-2 no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span
                          aria-hidden="true"
                          className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-primary"
                        >
                          <Icon className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-foreground">{tool.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">{tool.category}</span>
                        </span>
                        <ArrowRight
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/saved-row:opacity-100"
                        />
                      </a>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            aria-label={t("removeLabel", { name: tool.name })}
                            aria-pressed
                            disabled={state.pending}
                            size="icon-xs"
                            variant="ghost"
                            className="shrink-0 text-primary hover:bg-destructive-soft hover:text-destructive"
                            onClick={async () => {
                              if (await store.change(tool.toolId, false)) {
                                setRemoved(tool);
                                setNotice(t("removed", { name: tool.name }));
                                closeButton.current?.focus();
                              }
                            }}
                          >
                            <Bookmark aria-hidden="true" className="size-3.5 fill-current" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t("remove")}</TooltipContent>
                      </Tooltip>
                    </div>
                  );
                })}
              </div>
            ) : (
              <ContentState
                className="px-5 py-7"
                density="panel"
                headingLevel="h3"
                icon={<Bookmark />}
                title={t("emptyTitle")}
                description={t("emptyDescription")}
                action={
                  <Button asChild variant="outline" size="sm">
                    <a href={siteHref("/")} onClick={() => setOpen(false)}>
                      {t("browse")}
                      <ArrowRight aria-hidden="true" className="size-3.5" />
                    </a>
                  </Button>
                }
              />
            )}
            {activeRemoved ? (
              <div className="flex items-center justify-between gap-2 border-t border-border bg-muted/50 px-4 py-2 text-xs text-muted-foreground">
                <span className="min-w-0 truncate">{t("removed", { name: activeRemoved.name })}</span>
                <Button
                  className="shrink-0 font-semibold text-primary hover:bg-accent hover:text-primary"
                  variant="ghost"
                  size="xs"
                  disabled={state.pending}
                  onClick={async () => {
                    if (await store.change(activeRemoved.toolId, true)) {
                      setNotice(t("restored", { name: activeRemoved.name }));
                      setRemoved(null);
                    }
                  }}
                >
                  {t("undo")}
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
        <p aria-live="polite" className="sr-only">
          {notice}
        </p>
      </TooltipProvider>
    );
  }
  return (
    <SavedContext.Provider value={contextValue}>
      {children}
      <Popover.Root open={open && !mobile} onOpenChange={setOpen}>
        <Popover.Anchor virtualRef={virtualAnchor} />
        <Popover.Portal>
          <Popover.Content
            aria-label={t("title")}
            align="end"
            side="bottom"
            sideOffset={8}
            collisionPadding={16}
            onCloseAutoFocus={restoreFocus}
            className="z-[80] w-[360px] max-w-[calc(100vw-32px)] origin-[var(--radix-popover-content-transform-origin)] overflow-hidden rounded-xl border border-border bg-card p-0 text-foreground shadow-xl outline-none data-[state=open]:animate-[canopy-pop-in_var(--duration-ui)_var(--ease-out)] data-[state=closed]:animate-[canopy-pop-out_var(--duration-ui-exit)_var(--ease-out)] motion-reduce:animate-none"
          >
            {!mobile ? body : null}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <Dialog.Root open={open && mobile} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[70] bg-black/30 data-[state=open]:animate-[canopy-fade-in_var(--duration-ui)_var(--ease-out)] data-[state=closed]:animate-[canopy-fade-out_var(--duration-ui-exit)_var(--ease-out)] motion-reduce:animate-none" />
          <Dialog.Content
            onCloseAutoFocus={restoreFocus}
            className="fixed inset-x-0 bottom-0 z-[80] max-h-[85dvh] overflow-y-auto rounded-t-2xl border border-border bg-card p-0 pb-[max(12px,env(safe-area-inset-bottom))] text-foreground shadow-lg outline-none"
          >
            <Dialog.Title className="sr-only">{t("title")}</Dialog.Title>
            <Dialog.Description className="sr-only">{t("description")}</Dialog.Description>
            {mobile ? body : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </SavedContext.Provider>
  );
}

export function SavedToolsTrigger({
  className,
  menu = false,
  onActivate,
}: {
  className?: string;
  menu?: boolean;
  onActivate?: () => void;
}) {
  const t = useTranslations("Saved");
  const saved = useContext(SavedContext);
  return (
    <Button
      data-saved-trigger
      aria-haspopup="dialog"
      aria-expanded={saved?.open ?? false}
      className={cn(menu ? "w-full justify-start" : "rounded-full", className)}
      variant={menu ? "ghost" : "outline"}
      size={menu ? "default" : "sm"}
      onClick={(event) => {
        saved?.show(event.currentTarget);
        onActivate?.();
      }}
    >
      <Bookmark aria-hidden="true" className="size-4 text-muted-foreground" />
      {t(menu ? "title" : "short")}
    </Button>
  );
}

export function SaveToolButton({
  href,
  iconOnly = false,
  className,
}: {
  href?: string;
  iconOnly?: boolean;
  className?: string;
}) {
  const t = useTranslations("Saved");
  const reduced = useReducedMotion();
  const saved = useContext(SavedContext);
  const registerConsumer = saved?.registerConsumer;
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => (href ? registerConsumer?.() : undefined), [href, registerConsumer]);
  const normalizedHref = href
    ? unlocalizedPathname(href).replace(/^(\/(?:devtools|media|pdf|design|paperwork)\/[^/]+)\/[^/]+$/, "$1")
    : undefined;
  const tool = normalizedHref
    ? saved?.state.tools.find((item) => unlocalizedPathname(item.href) === normalizedHref)
    : undefined;
  if (!saved || !tool) return null;
  const active = saved.state.ids.includes(tool.toolId);
  const label = t(active ? "removeLabel" : "saveLabel", { name: tool.name });
  const text = t(active ? "bookmarked" : "save");
  const control = (
    <Button
      aria-label={label}
      aria-pressed={active}
      disabled={saved.state.pending || saved.state.status !== "ready"}
      size={iconOnly ? "icon" : "sm"}
      variant={iconOnly ? "ghost" : "outline"}
      className={cn(!iconOnly && "max-sm:w-8 max-sm:px-0", active && ACTIVE_SAVE_BUTTON_CLASS_NAME, className)}
      onClick={async () => {
        const success = await saved.store.change(tool.toolId, !active);
        setFailed(!success);
        setMessage(success ? t(active ? "removed" : "saved", { name: tool.name }) : t("saveFailed"));
      }}
    >
      <motion.span
        animate={reduced ? undefined : { scale: active ? [1, 1.18, 1] : 1 }}
        className="inline-flex shrink-0 items-center"
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      >
        <Bookmark aria-hidden="true" className={active ? "fill-current" : undefined} />
      </motion.span>
      {!iconOnly && (
        <span className="max-sm:sr-only">
          <AnimatedButtonLabel text={text} />
        </span>
      )}
    </Button>
  );
  return (
    <span className={cn("inline-flex flex-col", iconOnly ? "items-end" : "items-start")}>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>{control}</TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <span role="status" className={failed ? "mt-1 max-w-48 text-xs text-destructive" : "sr-only"}>
        {message}
      </span>
    </span>
  );
}

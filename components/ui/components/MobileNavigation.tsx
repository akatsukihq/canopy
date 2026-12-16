"use client";
import { useLocale, useTranslations } from "next-intl";
import { localizeHref, type Locale } from "@/lib/i18n/config";

import { subdomainHref } from "../../../lib/routing/subdomains.ts";
import { ArrowLeft, LogOut, Menu, Shield, UserRound, X } from "lucide-react";
import { SavedToolsTrigger } from "./SavedTools.tsx";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { GlobalToolSearch, useToolSearch } from "./GlobalToolSearch.tsx";
import { SITE_NAVIGATION_ITEMS, useNavSession, useSignOut, type AccountNavigationProps } from "./AccountNavigation.tsx";
import { cn } from "../lib/utils.ts";
import { matchBreakpoint } from "../lib/breakpoints.ts";

const linkClass =
  "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-base font-medium text-foreground no-underline outline-none hover:bg-accent hover:text-accent-foreground hover:[&_svg]:text-current focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:text-primary";

export function MobileNavigation({
  account,
  publicSiteUrl = account?.publicSiteUrl,
  currentHref,
  showSearch = true,
}: {
  account?: AccountNavigationProps;
  publicSiteUrl?: string;
  currentHref: string;
  showSearch?: boolean;
}) {
  const t = useTranslations("Common");
  const locale = useLocale() as Locale;
  const [panel, setPanel] = useState<"menu" | null>(null);
  const { isOpen: searchOpen, closeSearch } = useToolSearch();
  const [position, setPosition] = useState({ top: 72, availableHeight: 600 });
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const user = useNavSession(account ? account.user : null);
  const returnTo = account?.returnTo ?? currentHref;
  const target = `${user ? "/auth/profile" : "/auth"}?${new URLSearchParams({ returnTo: localizeHref(returnTo, locale) })}`;
  const siteHref = (path: string) =>
    publicSiteUrl ? new URL(localizeHref(path, locale), publicSiteUrl).href : localizeHref(path, locale);
  const { pending, error, signOut } = useSignOut(account?.restricted ? "/auth" : siteHref("/"));
  const name = user?.name.trim() || t("account");
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
  useEffect(() => {
    if (searchOpen) setPanel(null);
  }, [searchOpen]);

  useEffect(() => {
    if (!panel) return;
    const update = () => {
      const top = Math.max(0, root.current?.closest("header")?.getBoundingClientRect().bottom ?? 60);
      const viewport = window.visualViewport;
      const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      setPosition({ top, availableHeight: Math.max(100, bottom - top - 16) });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, { passive: true });
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
    };
  }, [panel]);

  useEffect(() => {
    const desktop = matchBreakpoint({ min: "navigation" });
    const reset = () => {
      if (desktop.matches) setPanel(null);
    };
    desktop.addEventListener("change", reset);
    return () => desktop.removeEventListener("change", reset);
  }, []);

  useEffect(() => {
    if (panel !== "menu") return;
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node))
        setPanel(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPanel(null);
        toggle.current?.focus();
      }
    }
    // Move keyboard focus into the portalled navigation without opening a keyboard.
    menu.current?.querySelector<HTMLAnchorElement>("a")?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [panel]);

  return (
    <div ref={root} className="flex shrink-0 items-center gap-2 navigation:hidden">
      {showSearch ? <GlobalToolSearch publicSiteUrl={publicSiteUrl} mobile onOpen={() => setPanel(null)} /> : null}
      <button
        ref={toggle}
        data-mobile-menu-toggle
        type="button"
        aria-label={panel === "menu" ? t("closeMenu") : user ? t("openNavigationAccount", { name }) : t("openMenu")}
        aria-expanded={panel === "menu"}
        aria-controls={panel === "menu" ? menuId : undefined}
        className={cn(
          "flex h-11 shrink-0 items-center justify-center gap-2 rounded-full border border-input bg-card text-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
          user ? "px-2.5 compact:w-11 compact:px-0" : "w-11",
        )}
        onClick={() => {
          closeSearch(false);
          setPanel((previous) => (previous === "menu" ? null : "menu"));
        }}
      >
        {user ? (
          <span
            aria-hidden="true"
            className="grid size-7 place-items-center rounded-full bg-accent text-[11px] font-semibold text-primary compact:hidden"
          >
            {initials}
          </span>
        ) : null}
        {panel === "menu" ? (
          <X aria-hidden="true" className="size-5" />
        ) : (
          <Menu aria-hidden="true" className="size-5" />
        )}
      </button>
      {panel
        ? createPortal(
            <>
              <div
                aria-hidden="true"
                className="fixed inset-x-0 bottom-0 z-40 navigation:hidden"
                style={{ top: position.top }}
                onPointerDown={() => setPanel(null)}
              />
              {panel === "menu" ? (
                <div
                  ref={menu}
                  id={menuId}
                  className="fixed inset-x-0 bottom-0 z-[60] overflow-y-auto overscroll-contain border-b border-border bg-card px-4 py-5 text-foreground shadow-lg compact:bottom-auto compact:left-auto compact:right-4 compact:mt-2 compact:w-80 compact:max-h-[var(--navigation-menu-height)] compact:rounded-xl compact:border navigation:hidden"
                  style={
                    {
                      top: position.top,
                      "--navigation-menu-height": `${position.availableHeight}px`,
                    } as CSSProperties
                  }
                >
                  <p className="text-xl font-semibold">{t("explore")}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{t("exploreDescription")}</p>
                  <nav aria-label={t("navigation")} className="mt-3">
                    {SITE_NAVIGATION_ITEMS.map(({ href, messageKey, icon: Icon }) => (
                      <a
                        key={href}
                        href={siteHref(href)}
                        className={linkClass}
                        aria-current={currentHref === href ? "page" : undefined}
                        onClick={() => setPanel(null)}
                      >
                        <Icon aria-hidden="true" className="size-[18px] text-muted-foreground" />
                        {t(messageKey)}
                      </a>
                    ))}
                  </nav>
                  <div className="mt-2 space-y-3 border-t border-border pt-2">
                    <SavedToolsTrigger menu className={linkClass} onActivate={() => setPanel(null)} />
                    {user ? (
                      <div role="group" aria-label={t("account")} className="space-y-1 rounded-xl bg-muted p-2">
                        <div className="flex min-w-0 items-center gap-3 px-1 pt-2 pb-3">
                          <span
                            aria-hidden="true"
                            className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-primary"
                          >
                            {initials}
                          </span>
                          <span className="min-w-0 break-words text-sm font-semibold">{name}</span>
                        </div>
                        {!account?.restricted ? (
                          <a href={target} className={linkClass} onClick={() => setPanel(null)}>
                            <UserRound aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
                            {t("profile")}
                          </a>
                        ) : null}
                        {!account?.restricted && user.isAdmin ? (
                          <a
                            href={account?.isAdminPage ? siteHref("/") : subdomainHref("admin")}
                            className={linkClass}
                            onClick={() => setPanel(null)}
                          >
                            {account?.isAdminPage ? (
                              <ArrowLeft aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
                            ) : (
                              <Shield aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
                            )}
                            {t(account?.isAdminPage ? "backToProduct" : "admin")}
                          </a>
                        ) : null}
                        <div className="border-t border-border pt-1">
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => void signOut()}
                            className={cn(
                              linkClass,
                              "w-full text-destructive hover:bg-destructive/10 hover:text-destructive disabled:opacity-60",
                            )}
                          >
                            <LogOut aria-hidden="true" className="size-[18px] shrink-0" />
                            <span role="status">{t(pending ? "signingOut" : "signOut")}</span>
                          </button>
                        </div>
                        {error ? (
                          <p className="px-3 text-sm text-destructive" role="alert">
                            {error}
                          </p>
                        ) : null}
                      </div>
                    ) : account?.showSignIn !== false ? (
                      <a
                        href={target}
                        className="flex min-h-12 items-center justify-center rounded-lg bg-primary px-4 font-semibold text-primary-foreground no-underline focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => setPanel(null)}
                      >
                        {t("signIn")}
                      </a>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </>,
            document.body,
          )
        : null}
    </div>
  );
}

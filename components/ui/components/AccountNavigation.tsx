"use client";
import { useLocale, useTranslations } from "next-intl";
import { localizeHref, type Locale } from "@/lib/i18n/config";
import { subdomainHref } from "../../../lib/routing/subdomains.ts";
import { Caption, P } from "./typography.tsx";

import {
  ArrowLeft,
  ArrowLeftRight,
  BookOpen,
  Braces,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CodeXml,
  Database,
  Download,
  FileCheck2,
  FileCode,
  FileOutput,
  FileSearch,
  Files,
  Film,
  FolderTree,
  Globe,
  ImagePlay,
  Images,
  KeyRound,
  LayoutGrid,
  LogOut,
  Minimize2,
  Music,
  Network,
  Palette,
  PenTool,
  QrCode,
  ScanLine,
  Shield,
  Sparkles,
  SquareTerminal,
  Table2,
  Type,
  UserRound,
  Wand2,
  type LucideIcon,
} from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useState } from "react";
import { useUnsavedChangesGuard } from "@/components/canopy/UnsavedChangesGuard";
import { Button } from "./button.tsx";
import { PreviewIcon, useEcosystemGroups } from "./EcosystemTabFilters.tsx";
import { cn } from "../lib/utils.ts";

export type NavSessionUser = { name: string; isAdmin?: boolean };

const NAV_SESSION_CACHE_TTL_MS = 60_000;
let navSessionCache: { fetchedAt: number; user: NavSessionUser | null } | null = null;
let navSessionPromise: Promise<NavSessionUser | null> | null = null;

export function resetNavSessionCache() {
  navSessionCache = null;
  navSessionPromise = null;
}

function loadNavSession(): Promise<NavSessionUser | null> {
  if (navSessionCache && Date.now() - navSessionCache.fetchedAt < NAV_SESSION_CACHE_TTL_MS) {
    return Promise.resolve(navSessionCache.user);
  }
  if (!navSessionPromise) {
    navSessionPromise = fetch("/api/auth/nav-session", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) return null;
        const data = (await response.json()) as { user?: NavSessionUser | null };
        const user =
          data && typeof data === "object" && data.user && typeof data.user.name === "string"
            ? { name: data.user.name, isAdmin: Boolean(data.user.isAdmin) }
            : null;
        navSessionCache = { fetchedAt: Date.now(), user };
        return user;
      })
      .catch(() => null)
      .finally(() => {
        navSessionPromise = null;
      });
  }
  return navSessionPromise;
}

/**
 * Resolves the signed-in navigation user.
 * - When `explicitUser` is provided (`null` or user object), uses it directly without fetching.
 * - When `explicitUser` is `undefined` (cacheable public ISR pages), hydrates client-side after mount
 *   through a single deduplicated request so SSR HTML stays 100% unauthenticated and cacheable.
 */
export function useNavSession(explicitUser: NavSessionUser | null | undefined): NavSessionUser | null {
  const [hydratedUser, setHydratedUser] = useState<NavSessionUser | null>(null);

  useEffect(() => {
    if (explicitUser !== undefined) return;
    if (typeof fetch !== "function") return;
    let active = true;
    void loadNavSession().then((resolved) => {
      if (active && resolved) setHydratedUser(resolved);
    });
    return () => {
      active = false;
    };
  }, [explicitUser]);

  return explicitUser !== undefined ? explicitUser : hydratedUser;
}

export type AccountNavigationProps = {
  className?: string;
  isAdminPage?: boolean;
  publicSiteUrl?: string;
  returnTo: string;
  restricted?: boolean;
  showSignIn?: boolean;
  user?: NavSessionUser | null;
};

const itemClassName =
  "flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-4";

export const SITE_NAVIGATION_ITEMS = [
  { href: "/", label: "All tools", messageKey: "allTools", icon: LayoutGrid },
  { href: "/pdf", label: "PDF", messageKey: "pdf", icon: FileCheck2 },
  { href: "/devtools", label: "Developer", messageKey: "developer", icon: CodeXml },
  { href: "/media", label: "Media", messageKey: "media", icon: ImagePlay },
  { href: "/design", label: "Design", messageKey: "design", icon: Palette },
  { href: "/downloaders", label: "Downloaders", messageKey: "downloaders", icon: Download },
  { href: "/paperwork", label: "Documents", messageKey: "documents", icon: Files },
  { href: "/blog", label: "Blog", messageKey: "blog", icon: BookOpen },
];

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  "json-tools": Braces,
  "csv-data-tools": Table2,
  "text-tools": Type,
  "encoding-decoding": ArrowLeftRight,
  "hashing-crypto": Shield,
  "jwt-api-tools": KeyRound,
  "web-markup-tools": FileCode,
  "color-design-tools": Palette,
  "svg-vector-tools": PenTool,
  "date-time-tools": CalendarClock,
  "developer-generators": Sparkles,
  compilers: SquareTerminal,
  "database-tools": Database,
  "diagram-tools": Network,
  "seo-domain-tools": Globe,
  "infra-devops-tools": SquareTerminal,
  "pdf-conversion": FileOutput,
  "pdf-organization": FolderTree,
  "pdf-signing": PenTool,
  "pdf-ocr-extract": FileSearch,
  "pdf-optimization": Minimize2,
  "image-conversion": Images,
  "image-editing": ScanLine,
  "image-ai": Wand2,
  "image-assets": QrCode,
  "video-tools": Film,
  "audio-tools": Music,
  "cloud-storage-downloaders": Download,
};

export function useSignOut(destination: string) {
  const t = useTranslations("Common");
  const { confirmDiscard } = useUnsavedChangesGuard();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function performSignOut() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) throw new Error("Sign out failed");
      resetNavSessionCache();
      window.location.assign(destination);
    } catch {
      setError(t("signOutFailed"));
      setPending(false);
    }
  }

  function signOut() {
    if (pending) return;
    confirmDiscard(() => {
      void performSignOut();
    });
  }

  return { pending, error, signOut };
}

export function SwitchAccountButton({ returnTo }: { returnTo: string }) {
  const { pending, error, signOut } = useSignOut(`/auth?${new URLSearchParams({ returnTo })}`);

  return (
    <div>
      <Button disabled={pending} onClick={() => void signOut()} variant="secondary">
        {pending ? "Signing out…" : "Switch account"}
      </Button>
      {error ? (
        <P className="mt-2 text-destructive" role="alert">
          {error}
        </P>
      ) : null}
    </div>
  );
}

export function AccountNavigation({
  className,
  isAdminPage = false,
  publicSiteUrl,
  returnTo,
  restricted = false,
  showSignIn = true,
  user: explicitUser,
}: AccountNavigationProps) {
  const t = useTranslations("Common");
  const locale = useLocale() as Locale;
  const user = useNavSession(explicitUser);
  const [open, setOpen] = useState(false);
  const groups = useEcosystemGroups(open && !restricted);
  const siteHref = (path: string) =>
    publicSiteUrl ? new URL(localizeHref(path, locale), publicSiteUrl).href : localizeHref(path, locale);
  const { pending, error, signOut } = useSignOut(restricted ? "/auth" : siteHref("/"));
  const target = `${user ? "/auth/profile" : "/auth"}?${new URLSearchParams({ returnTo: localizeHref(returnTo, locale) })}`;
  const accountName = user?.name.trim() || t("account");
  const initials = accountName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");

  if (!user && !showSignIn) return null;

  return (
    <nav aria-label={t("account")} className={cn("flex items-center", className)}>
      {user ? (
        <DropdownMenu.Root open={open} onOpenChange={setOpen}>
          <DropdownMenu.Trigger asChild>
            <Button
              aria-label={t("openAccount", { name: accountName })}
              className="group h-10 max-w-32 gap-2 rounded-full border border-border bg-muted py-1 pe-2.5 ps-1 text-foreground hover:border-primary/40 hover:bg-accent compact:max-w-48"
              variant="ghost"
            >
              <Caption
                aria-hidden="true"
                className="grid size-[30px] shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"
              >
                {initials}
              </Caption>
              <Caption className="truncate">{accountName}</Caption>
              <ChevronDown
                aria-hidden="true"
                className="size-[13px] shrink-0 text-muted-foreground group-hover:text-accent-foreground"
              />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={8}
              collisionPadding={12}
              className="z-[100] max-h-[var(--radix-dropdown-menu-content-available-height)] w-56 max-w-[calc(100vw-24px)] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg"
            >
              {!restricted ? (
                <DropdownMenu.Group className="[@media(width>1024px)]:hidden">
                  {SITE_NAVIGATION_ITEMS.map(({ href, messageKey, icon: Icon }) => {
                    const label = t(messageKey);
                    const group = groups.find((group) => group.id === messageKey);
                    if (!group)
                      return (
                        <DropdownMenu.Item asChild className={itemClassName} key={href}>
                          <a href={siteHref(href)}>
                            <Icon aria-hidden="true" />
                            {label}
                          </a>
                        </DropdownMenu.Item>
                      );
                    const links =
                      group.id !== "documents" && group.categories.length
                        ? group.categories.map((category) => ({
                            ...category,
                            CategoryIcon:
                              CATEGORY_ICONS[new URLSearchParams(category.href.split("?")[1]).get("category") ?? ""] ??
                              LayoutGrid,
                          }))
                        : group.tools.map((tool) => ({ href: tool.href, label: tool.name, icon: tool.icon }));
                    return (
                      <DropdownMenu.Sub key={href}>
                        <DropdownMenu.SubTrigger
                          className={cn(
                            itemClassName,
                            "data-[state=open]:bg-accent data-[state=open]:text-accent-foreground",
                          )}
                        >
                          <Icon aria-hidden="true" />
                          {label}
                          <ChevronRight aria-hidden="true" className="ms-auto" />
                        </DropdownMenu.SubTrigger>
                        <DropdownMenu.Portal>
                          <DropdownMenu.SubContent
                            sideOffset={4}
                            collisionPadding={12}
                            className="z-[100] max-h-[var(--radix-dropdown-menu-content-available-height)] w-64 max-w-[calc(100vw-24px)] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg [@media(width>1024px)]:hidden"
                          >
                            <DropdownMenu.Item asChild className={itemClassName}>
                              <a href={siteHref(href)}>
                                <Icon aria-hidden="true" />
                                {t("allGroupTools", { group: label })}
                              </a>
                            </DropdownMenu.Item>
                            {links.length ? <DropdownMenu.Separator className="my-1 h-px bg-border" /> : null}
                            {links.map((link) => (
                              <DropdownMenu.Item asChild className={itemClassName} key={link.href}>
                                <a
                                  href={
                                    "icon" in link
                                      ? publicSiteUrl
                                        ? new URL(link.href, publicSiteUrl).href
                                        : link.href
                                      : siteHref(link.href)
                                  }
                                >
                                  {"icon" in link ? (
                                    <PreviewIcon icon={link.icon} />
                                  ) : (
                                    <link.CategoryIcon aria-hidden="true" className="shrink-0" />
                                  )}
                                  {link.label}
                                </a>
                              </DropdownMenu.Item>
                            ))}
                          </DropdownMenu.SubContent>
                        </DropdownMenu.Portal>
                      </DropdownMenu.Sub>
                    );
                  })}
                  <DropdownMenu.Separator className="my-1 h-px bg-border" />
                </DropdownMenu.Group>
              ) : null}
              {!restricted && user.isAdmin ? (
                <DropdownMenu.Item asChild className={itemClassName}>
                  <a href={isAdminPage ? siteHref("/") : subdomainHref("admin")}>
                    {isAdminPage ? <ArrowLeft aria-hidden="true" /> : <Shield aria-hidden="true" />}
                    {t(isAdminPage ? "backToProduct" : "admin")}
                  </a>
                </DropdownMenu.Item>
              ) : null}
              {!restricted ? (
                <DropdownMenu.Item asChild className={itemClassName}>
                  <a href={target}>
                    <UserRound aria-hidden="true" />
                    {t("profile")}
                  </a>
                </DropdownMenu.Item>
              ) : null}
              {!restricted ? <DropdownMenu.Separator className="my-1 h-px bg-border" /> : null}
              <DropdownMenu.Item
                aria-label={t(pending ? "signingOut" : "signOut")}
                className={cn(itemClassName, "text-destructive")}
                disabled={pending}
                onSelect={(event) => {
                  event.preventDefault();
                  void signOut();
                }}
              >
                <LogOut aria-hidden="true" />
                <span role="status">{t(pending ? "signingOut" : "signOut")}</span>
              </DropdownMenu.Item>
              {error ? (
                <P className="px-3 py-2 text-destructive" role="alert">
                  {error}
                </P>
              ) : null}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ) : (
        <a
          className="inline-flex h-10 items-center justify-center rounded-full bg-primary px-4 text-[13px] font-semibold text-primary-foreground no-underline outline-none transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          href={target}
          rel="nofollow"
        >
          {t("signIn")}
        </a>
      )}
    </nav>
  );
}

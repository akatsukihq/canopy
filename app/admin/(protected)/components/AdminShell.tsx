"use client";

import { appHref, internalSubdomainPath } from "@/lib/routing/subdomains.ts";
import {
  Button,
  Caption,
  BrandLockup,
  AccountNavigation,
  type AccountNavigationProps,
} from "@/components/ui/index.tsx";
import { Sparkles } from "lucide-react";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AdminGlobalSearch } from "./AdminGlobalSearch";
import { AdminNavigation } from "./AdminNavigation";
import { useAdminCompanionSettings } from "./assistant/AdminCompanionSettingsContext";

function isFullPageTemplateLifecycle(pathname: string) {
  return pathname.replace(/\/+$/, "").startsWith("/admin/templates/");
}

export function AdminShell({
  children,
  user,
  publicSiteUrl,
}: {
  children: ReactNode;
  user: AccountNavigationProps["user"];
  publicSiteUrl: string;
}) {
  const pathname = internalSubdomainPath("admin", usePathname());
  const { settings, settingsHydrated, restoreCompanion } = useAdminCompanionSettings();
  const showRestoreCompanion = settingsHydrated && settings.displayMode === "hidden";
  const isToolsCatalog = pathname === "/admin/tools";
  const isToolDetail = /^\/admin\/tools\/[^/]+\/?$/.test(pathname);
  const isBlogDocument = pathname.startsWith("/admin/blog/") && !pathname.startsWith("/admin/blog/taxonomy");

  if (isBlogDocument) {
    return <main className="fixed inset-0 overflow-hidden bg-card">{children}</main>;
  }

  if (isFullPageTemplateLifecycle(pathname)) {
    return <main className="min-h-dvh overflow-y-auto bg-muted">{children}</main>;
  }

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-background">
      <header className="z-50 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-surface-ink px-4 text-on-ink sm:px-6">
        <div className="flex shrink-0 items-center gap-3">
          <BrandLockup
            className="h-11 shrink-0 items-center text-on-ink hover:text-on-ink-muted focus-visible:ring-offset-surface-ink [&>img]:size-8 [&>span]:h-auto [&>span]:font-semibold"
            href={appHref("/admin/tools")}
            name="SmartTools"
          />
          <Caption className="border-l border-white/15 pl-3 text-on-ink-muted">Admin</Caption>
        </div>
        <div className="flex items-center gap-3">
          <AdminGlobalSearch />
          {showRestoreCompanion && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={restoreCompanion}
              className="rounded-full border-white/15 bg-white/10 text-on-ink hover:bg-white/15 hover:text-on-ink focus-visible:ring-offset-surface-ink"
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              Assistant
            </Button>
          )}
          <Caption className="hidden rounded-full bg-white/10 px-3 py-1.5 text-on-ink-muted compact:inline-flex">
            CONTROL PLANE
          </Caption>
          <AccountNavigation
            isAdminPage
            className="max-compact:[&_button>.truncate]:hidden [&_a]:border-white/15 [&_a]:bg-white/10 [&_a]:text-on-ink [&_a:hover]:bg-white/15"
            returnTo={appHref("/admin")}
            publicSiteUrl={publicSiteUrl}
            user={user}
          />
        </div>
      </header>
      <div className="flex min-h-0 w-full flex-1 flex-col lg:flex-row">
        {!isBlogDocument && (
          <aside className="shrink-0 overflow-hidden border-b border-border bg-card px-4 py-3 lg:h-full lg:w-60 lg:border-r lg:border-b-0 lg:px-4 lg:py-6">
            <Caption className="block mb-3 hidden px-3 text-muted-foreground lg:block">WORKSPACE</Caption>
            <AdminNavigation />
          </aside>
        )}
        <main
          className={
            isBlogDocument
              ? "min-h-0 min-w-0 flex-1 overflow-hidden"
              : `min-h-0 min-w-0 flex-1 overscroll-contain px-4 sm:px-6 lg:px-7 ${
                  isToolDetail
                    ? "overflow-hidden py-3 lg:py-4"
                    : isToolsCatalog
                      ? "overflow-y-auto py-6 lg:overflow-hidden lg:py-7"
                      : "overflow-y-auto py-6 lg:py-7"
                }`
          }
        >
          {children}
        </main>
      </div>
    </div>
  );
}

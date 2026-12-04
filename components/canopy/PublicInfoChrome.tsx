import { getOptionalSession } from "@/lib/auth/session.ts";
import { AccountNavigation, ProductHeader } from "@/components/ui/index.tsx";
import { CanopyFooter } from "@/components/canopy/CanopyFooter";
import { defaultLocale, isLocale, localizeHref } from "@/lib/i18n/config";
import { getLocale } from "next-intl/server";
import { headers } from "next/headers";
import type { ReactNode } from "react";

export default async function PublicInfoChrome({ children }: { children: ReactNode }) {
  const [session, requestedLocale] = await Promise.all([getOptionalSession(await headers()), getLocale()]);
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;

  return (
    <div className="flex min-h-screen flex-col bg-card text-foreground">
      <ProductHeader
        account={{ returnTo: "/", user: session?.user ?? null }}
        actions={<AccountNavigation returnTo="/" user={session?.user ?? null} />}
        className="min-h-[88px]"
        href={localizeHref("/", locale)}
        name="SmartTools"
      />
      <main className="grow">{children}</main>
      <CanopyFooter />
    </div>
  );
}

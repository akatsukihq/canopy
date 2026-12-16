import { AccountNavigation, ProductHeader } from "@/components/ui/index.tsx";
import { CanopyFooter } from "@/components/canopy/CanopyFooter";
import { defaultLocale, isLocale, localizeHref } from "@/lib/i18n/config";
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";

export default async function PublicInfoChrome({ children }: { children: ReactNode }) {
  const requestedLocale = await getLocale();
  const locale = isLocale(requestedLocale) ? requestedLocale : defaultLocale;

  return (
    <div className="flex min-h-screen flex-col bg-card text-foreground">
      <ProductHeader
        account={{ returnTo: "/" }}
        actions={<AccountNavigation returnTo="/" />}
        className="min-h-[88px]"
        href={localizeHref("/", locale)}
        name="SmartTools"
      />
      <main className="grow">{children}</main>
      <CanopyFooter />
    </div>
  );
}

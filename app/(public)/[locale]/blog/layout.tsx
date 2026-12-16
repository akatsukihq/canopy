import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { localizeHref, type Locale } from "@/lib/i18n/config";
import { AccountNavigation, ProductHeader } from "@/components/ui/index.tsx";
import { CanopyFooter } from "@/components/canopy/CanopyFooter";

export const metadata: Metadata = {
  title: { default: "SmartTools Blog", template: "%s | SmartTools" },
};

export default async function BlogLayout({ children }: { children: ReactNode }) {
  const [t, locale] = await Promise.all([getTranslations("Blog"), getLocale()]);
  const blogHref = localizeHref("/blog", locale as Locale);
  return (
    <div className="flex min-h-dvh flex-col bg-card text-foreground">
      <a className="sr-only focus:not-sr-only focus:p-4 focus:text-primary" href="#blog-main">
        {t("skipContent")}
      </a>
      <ProductHeader
        compact
        href={blogHref}
        name="SmartTools"
        account={{ returnTo: blogHref }}
        actions={<AccountNavigation returnTo={blogHref} />}
      />
      <main className="flex min-w-0 grow flex-col" id="blog-main">
        {children}
      </main>
      <CanopyFooter />
    </div>
  );
}

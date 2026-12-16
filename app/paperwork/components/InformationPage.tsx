import { CanopyFooter } from "@/components/canopy/CanopyFooter";
import {
  AccountNavigation,
  AppContainer,
  BackButton,
  Card,
  ProductHeader,
  ToolPageHeader,
} from "@/components/ui/index.tsx";
import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { isLocale, localizeHref } from "@/lib/i18n/config";

export default async function InformationPage({
  children,
  description,
  eyebrow,
  title,
}: {
  children: ReactNode;
  description: string;
  eyebrow: string;
  title: string;
}) {
  const [requestedLocale, t] = await Promise.all([getLocale(), getTranslations("About")]);
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const paperworkHref = localizeHref("/paperwork", locale);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <ProductHeader
        account={{ returnTo: paperworkHref }}
        actions={<AccountNavigation returnTo={paperworkHref} />}
        href={paperworkHref}
        name="Paperwork"
      />
      <main className="grow py-12 sm:py-16">
        <AppContainer>
          <BackButton className="mb-8" href={paperworkHref} label={t("back")} />
          <ToolPageHeader className="max-w-3xl" description={description} eyebrow={eyebrow} title={title} />
          <Card className="max-w-3xl space-y-7 p-6 sm:p-8">{children}</Card>
        </AppContainer>
      </main>
      <CanopyFooter />
    </div>
  );
}

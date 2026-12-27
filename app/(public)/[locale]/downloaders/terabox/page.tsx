import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getOptionalSession } from "@/lib/auth/session";
import { isLocale, localizeHref } from "@/lib/i18n/config";
import { getCommonMessages } from "@/lib/i18n/messages";
import { TeraBoxWorkspace } from "./components/TeraBoxWorkspace";

export const metadata: Metadata = {
  title: "TeraBox Downloader & Online Viewer",
  description:
    "Paste a public TeraBox share link to inspect files, watch supported videos online in your browser, or download them directly.",
};

export default async function TeraBoxDownloaderPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await getOptionalSession(await headers());
  const returnTo = localizeHref("/downloaders/terabox", locale);

  return (
    <NextIntlClientProvider locale={locale} messages={getCommonMessages(locale)}>
      <TeraBoxWorkspace
        account={{ returnTo, user: session?.user ?? null }}
        downloadersHref={localizeHref("/downloaders", locale)}
      />
    </NextIntlClientProvider>
  );
}

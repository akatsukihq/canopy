import { ArrowUpRight, Download, PlayCircle } from "lucide-react";
import { NextIntlClientProvider } from "next-intl";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CanopyFooter } from "@/components/canopy/CanopyFooter";
import {
  AccountNavigation,
  AppContainer,
  Badge,
  Card,
  Display,
  Lead,
  Overline,
  ProductHeader,
} from "@/components/ui/index.tsx";
import { getOptionalSession } from "@/lib/auth/session";
import { isLocale, localizeHref } from "@/lib/i18n/config";
import { getCommonMessages } from "@/lib/i18n/messages";

const DOWNLOADER_TOOLS = [
  {
    slug: "terabox",
    name: "TeraBox Downloader & Viewer",
    description: "Paste a public TeraBox share link to watch videos online or download files directly.",
    badge: "View & Download",
  },
] as const;

export default async function DownloadersIndexPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await getOptionalSession(await headers());
  const returnTo = localizeHref("/downloaders", locale);

  return (
    <NextIntlClientProvider locale={locale} messages={getCommonMessages(locale)}>
      <div className="flex min-h-screen flex-col bg-background text-foreground">
        <ProductHeader
          href={returnTo}
          name="Downloaders"
          account={{ returnTo, user: session?.user ?? null }}
          actions={<AccountNavigation returnTo={returnTo} user={session?.user ?? null} />}
        />
        <main className="flex-1">
          <section className="border-b border-border bg-muted/40 py-10 sm:py-12">
            <AppContainer className="max-w-5xl">
              <Overline className="text-primary">Downloaders</Overline>
              <Display className="mt-3 font-semibold leading-[1.08] tracking-tight md:text-[48px]">
                View online or save
                <br />
                <span className="text-primary">directly to your device.</span>
              </Display>
              <Lead className="mt-4 max-w-2xl text-muted-foreground">
                Stream supported public share links in your browser or download files directly without extra apps.
              </Lead>
            </AppContainer>
          </section>

          <section className="py-10">
            <AppContainer className="max-w-5xl">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {DOWNLOADER_TOOLS.map((tool) => (
                  <a
                    key={tool.slug}
                    href={localizeHref(`/downloaders/${tool.slug}`, locale)}
                    className="group block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    <Card className="flex h-full flex-col justify-between gap-4 p-5 shadow-none transition-colors group-hover:border-primary/50 group-hover:bg-muted/30">
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex size-10 items-center justify-center rounded-lg bg-accent text-primary">
                            <PlayCircle aria-hidden="true" className="size-5" />
                          </span>
                          <Badge className="border-0 bg-accent text-primary" variant="secondary">
                            {tool.badge}
                          </Badge>
                        </div>
                        <div className="space-y-1.5">
                          <h2 className="font-heading text-lg font-semibold text-foreground">{tool.name}</h2>
                          <p className="text-sm leading-relaxed text-muted-foreground">{tool.description}</p>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-primary">
                        <Download aria-hidden="true" className="size-4" />
                        Open tool
                        <ArrowUpRight
                          aria-hidden="true"
                          className="size-4 transition-transform group-hover:translate-x-0.5"
                        />
                      </span>
                    </Card>
                  </a>
                ))}
              </div>
            </AppContainer>
          </section>
        </main>
        <CanopyFooter />
      </div>
    </NextIntlClientProvider>
  );
}

import config from "@/lib/config/config.ts";
import type { Metadata } from "next";
import { SavedToolsProvider } from "@/components/ui/index.tsx";
import { GlobalToolSearchProvider } from "@/components/ui/components/GlobalToolSearch";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { Analytics } from "@/components/analytics/Analytics";
import { measurementId } from "@/lib/analytics/ga4";
import { Caveat, Funnel_Sans, Geist, Geist_Mono, Inter } from "next/font/google";
import "@/app/globals.css";
import { NextIntlClientProvider } from "next-intl";
import { SerwistProvider } from "@serwist/next/react";
import { defaultLocale, direction, type Locale } from "@/lib/i18n/config";
import { getCommonMessages } from "@/lib/i18n/messages";
import { DirectionProvider } from "./DirectionProvider";
import { UnsavedChangesGuardProvider } from "@/components/canopy/UnsavedChangesGuard";

const SW_REGISTRATION_OPTIONS: RegistrationOptions = { type: "classic" };

const inter = Inter({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-inter",
});

const geist = Geist({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-geist",
});

const geistMono = Geist_Mono({
  display: "swap",
  preload: false,
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

const funnelSans = Funnel_Sans({
  display: "swap",
  preload: false,
  subsets: ["latin"],
  variable: "--font-funnel-sans",
});

const caveat = Caveat({
  display: "swap",
  preload: false,
  subsets: ["latin"],
  variable: "--font-caveat",
});

const DEFAULT_OG_IMAGE = {
  url: "/opengraph-image.png",
  width: 1200,
  height: 630,
  alt: "SmartTools — Free Online Developer, PDF, Image & Paperwork Tools",
};

const SPECULATION_RULES = JSON.stringify({
  prefetch: [
    {
      source: "document",
      where: {
        and: [
          { href_matches: "/*" },
          { not: { href_matches: "/auth*" } },
          { not: { href_matches: "/admin*" } },
          { not: { href_matches: "/api*" } },
          { not: { href_matches: "/account*" } },
          { not: { href_matches: "/cdn-cgi/*" } },
        ],
      },
      eagerness: "moderate",
    },
  ],
});

export const documentMetadata: Metadata = {
  metadataBase: new URL(config.appUrl),
  title: "SmartTools",
  description: "Focused utilities for everyday work.",
  applicationName: "SmartTools",
  alternates: {
    types: {
      "application/rss+xml": "/blog/feed.xml",
    },
  },
  openGraph: {
    siteName: "SmartTools",
    type: "website",
    images: [DEFAULT_OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    images: [DEFAULT_OG_IMAGE.url],
  },
  icons: {
    icon: [{ url: "/logo.svg", type: "image/svg+xml", sizes: "any" }],
    shortcut: [{ url: "/logo.svg", type: "image/svg+xml", sizes: "any" }],
  },
};

export function DocumentRoot({
  children,
  locale = defaultLocale,
  publicTracking = true,
}: Readonly<{ children: React.ReactNode; locale?: Locale; publicTracking?: boolean }>) {
  const serviceWorkerEnabled = config.environment === "production";
  const content = (
    <NextIntlClientProvider locale={locale} messages={getCommonMessages(locale)} timeZone="UTC">
      <DirectionProvider dir={direction(locale)}>
        <UnsavedChangesGuardProvider>
          <SavedToolsProvider publicSiteUrl={config.appUrl}>
            <GlobalToolSearchProvider publicSiteUrl={config.appUrl}>
              {publicTracking ? (
                <Analytics measurementId={measurementId(config.analytics)}>{children}</Analytics>
              ) : (
                children
              )}
            </GlobalToolSearchProvider>
          </SavedToolsProvider>
        </UnsavedChangesGuardProvider>
      </DirectionProvider>
    </NextIntlClientProvider>
  );

  return (
    <html
      className={`${inter.variable} ${geist.variable} ${geistMono.variable} ${funnelSans.variable} ${caveat.variable} print:bg-white`}
      data-scroll-behavior="smooth"
      lang={locale}
      dir={direction(locale)}
    >
      <head>
        {publicTracking ? (
          <>
            <script
              suppressHydrationWarning
              type="speculationrules"
              dangerouslySetInnerHTML={{ __html: SPECULATION_RULES }}
            />
            <script
              async
              src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-5442003096820885"
              crossOrigin="anonymous"
            />
          </>
        ) : null}
      </head>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased print:bg-white print:text-black">
        {serviceWorkerEnabled ? (
          <SerwistProvider swUrl="/sw.js" cacheOnNavigation reloadOnOnline options={SW_REGISTRATION_OPTIONS}>
            {content}
          </SerwistProvider>
        ) : (
          content
        )}
        {publicTracking ? <SpeedInsights /> : null}
      </body>
    </html>
  );
}

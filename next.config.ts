import config from "./lib/config/config.ts";
import publicConfig from "./lib/config/public.ts";
import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import { fileURLToPath } from "node:url";
import createNextIntlPlugin from "next-intl/plugin";
import { locales } from "./lib/i18n/config";

const withNextIntl = createNextIntlPlugin("./lib/i18n/request.ts");

const appRoot = fileURLToPath(new URL(".", import.meta.url));
const browserEmptyModule = fileURLToPath(new URL("./lib/paperwork/browserEmptyModule.ts", import.meta.url));
const development = config.environment !== "production";
const sentryOrigin = publicConfig.sentryDsn ? new URL(publicConfig.sentryDsn).origin : "";
const rawMediaVendorOrigin = (process.env.NEXT_PUBLIC_MEDIA_VENDOR_ORIGIN ?? "").trim();
let mediaVendorOrigin = "";
if (rawMediaVendorOrigin) {
  try {
    mediaVendorOrigin = new URL(rawMediaVendorOrigin).origin;
  } catch {
    mediaVendorOrigin = "";
  }
}
const rawHtmlPreviewOrigin = (publicConfig.htmlPreviewOrigin ?? "").trim();
let htmlPreviewOrigin = "";
if (rawHtmlPreviewOrigin) {
  try {
    htmlPreviewOrigin = new URL(rawHtmlPreviewOrigin).origin;
  } catch {
    htmlPreviewOrigin = "";
  }
}
const extraMediaConnectOrigins = mediaVendorOrigin
  ? ` ${mediaVendorOrigin}`
  : " https://staticimgly.com https://cdn.jsdelivr.net";
const extraMediaScriptOrigins = mediaVendorOrigin ? ` ${mediaVendorOrigin}` : "";
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://www.googletagmanager.com https://static.cloudflareinsights.com${extraMediaScriptOrigins}${development ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data: https://res.cloudinary.com https://*.google-analytics.com https://*.googletagmanager.com",
  "media-src 'self' blob: data:",
  "font-src 'self'",
  `connect-src 'self' blob: data: https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com${extraMediaConnectOrigins}${sentryOrigin ? ` ${sentryOrigin}` : ""}${development ? " ws: http:" : ""}`,
  "worker-src 'self' blob:",
  `frame-src 'self' blob:${htmlPreviewOrigin ? ` ${htmlPreviewOrigin}` : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const mediaSecurityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "Referrer-Policy", value: "no-referrer" },
  {
    key: "Permissions-Policy",
    value: "camera=(), display-capture=(), geolocation=(), microphone=(), payment=(), usb=()",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
];

const workerIsolationHeaders = [{ key: "Cross-Origin-Embedder-Policy", value: "require-corp" }];

// Baseline for every route. No Content-Security-Policy here: the strict one above blocks AdSense, which public pages load.
// `/media` rules come later in headers(), so their stricter Referrer-Policy and frame rules win for the same key.
const siteSecurityHeaders = [
  ...(development ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains; preload" }]),
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), display-capture=(), geolocation=(), microphone=(), payment=(), usb=()",
  },
];

// Search engines treat www and the apex as two sites, so send www to the canonical origin with one permanent hop.
const appOrigin = new URL(config.appUrl);
const wwwRedirects =
  appOrigin.protocol === "https:" && !appOrigin.hostname.startsWith("www.")
    ? [
        {
          source: "/:path*",
          has: [{ type: "host" as const, value: `www.${appOrigin.hostname}` }],
          destination: `${appOrigin.origin}/:path*`,
          permanent: true,
        },
      ]
    : [];

const nextConfig: NextConfig = {
  // Only the public product URL is exposed; authentication secrets stay server-side.
  env: { APP_URL: config.appUrl },
  output: "standalone",
  outputFileTracingRoot: appRoot,
  outputFileTracingExcludes: {
    "/*": ["./scripts/seed-assets/**/*"],
  },
  reactStrictMode: true,
  poweredByHeader: false,
  // Extend Next.js's built-in HTML-limited bot list with AI search and user-triggered crawlers
  // so routes with `loading.tsx` (e.g. /blog) send complete blocking HTML instead of Suspense shells.
  htmlLimitedBots:
    /[\w-]+-Google|Google-[\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight|OAI-SearchBot|ChatGPT-User|GPTBot|Claude-SearchBot|Claude-User|ClaudeBot|PerplexityBot|Perplexity-User|Meta-ExternalAgent|TelegramBot|ClaudeSEO/i,
  images: {
    formats: ["image/avif", "image/webp"],
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  experimental: {
    globalNotFound: true,
    serverActions: {
      bodySizeLimit: "6mb",
    },
  },
  turbopack: {
    resolveAlias: {
      "@": appRoot,
      // Browser shims for Node builtins pulled in transitively by the paperwork
      // PDF stack (@pdfme/*, @react-pdf/renderer, fontkit). No first-party code
      // imports these. Mirrors the webpack() aliases below so `next build` and
      // `next dev` resolve identically.
      module: { browser: "./lib/paperwork/browserEmptyModule.ts" },
      "fs/promises": { browser: "./lib/paperwork/browserEmptyModule.ts" },
      url: { browser: "./lib/paperwork/browserEmptyModule.ts" },
      zlib: { browser: "./lib/paperwork/browserEmptyModule.ts" },
    },
  },
  webpack(config, { isServer, webpack }) {
    config.resolve.alias["@"] = appRoot;
    if (!isServer) {
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(/^node:/, (resource: { request: string }) => {
          resource.request = resource.request.replace(/^node:/, "");
        }),
      );
      Object.assign(config.resolve.alias, {
        "fs/promises": browserEmptyModule,
        module: browserEmptyModule,
        url: browserEmptyModule,
        zlib: browserEmptyModule,
      });
    }
    return config;
  },
  transpilePackages: [
    "@jsquash/avif",
    "@jsquash/jpeg",
    "@jsquash/oxipng",
    "@jsquash/png",
    "@jsquash/resize",
    "@jsquash/webp",
    "heic-to",
    "pdfjs-dist",
    "qpdf-wasm",
  ],
  async redirects() {
    return wwwRedirects;
  },
  async headers() {
    return [
      { source: "/:path*", headers: siteSecurityHeaders },
      { source: "/media/:path*", headers: mediaSecurityHeaders },
      { source: `/:locale(${locales.join("|")})/media/:path*`, headers: mediaSecurityHeaders },
      { source: "/pdf/:path*", headers: mediaSecurityHeaders },
      { source: `/:locale(${locales.join("|")})/pdf/:path*`, headers: mediaSecurityHeaders },
      { source: "/devtools/data-pipeline", headers: mediaSecurityHeaders },
      { source: `/:locale(${locales.join("|")})/devtools/data-pipeline`, headers: mediaSecurityHeaders },
      {
        // QR Code Scanner supports optional local webcam scanning; allow camera only on its route.
        source: "/media/qr-code-scanner",
        headers: [
          {
            key: "Permissions-Policy",
            value: "camera=(self), display-capture=(), geolocation=(), microphone=(), payment=(), usb=()",
          },
        ],
      },
      {
        source: `/:locale(${locales.join("|")})/media/qr-code-scanner`,
        headers: [
          {
            key: "Permissions-Policy",
            value: "camera=(self), display-capture=(), geolocation=(), microphone=(), payment=(), usb=()",
          },
        ],
      },
      {
        // Version-named vendor files never change in place, so they cache for a year.
        source: "/media/vendor/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
      {
        // Version-named vendor files never change in place, so they cache for a year.
        source: "/code/vendor/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/_next/static/:path*",
        headers: workerIsolationHeaders,
      },
      {
        source: "/sitemap.xml",
        headers: [{ key: "Cache-Control", value: "public, s-maxage=3600, stale-while-revalidate=86400" }],
      },
      {
        source: "/sitemap/:path*",
        headers: [{ key: "Cache-Control", value: "public, s-maxage=3600, stale-while-revalidate=86400" }],
      },
    ];
  },
};

// The service worker (`app/sw.ts` -> `public/sw.js`) is bundled after `next build`
// by `scripts/build-sw.mjs` so Next.js can build with Turbopack and its persistent
// build cache. Registration is handled by `<SerwistProvider>` in DocumentRoot.
export default withSentryConfig(withNextIntl(nextConfig), {
  org: config.sentry.org,
  project: config.sentry.project,
  authToken: config.sentry.authToken,
  release: { name: config.environment ?? "development" },
  silent: !config.ci,
  telemetry: false,
  sourcemaps: {
    // Temporarily disabled to reduce Vercel build memory usage.
    disable: true,
    deleteSourcemapsAfterUpload: true,
  },
});

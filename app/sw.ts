/// <reference lib="webworker" />
import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, RuntimeCaching, SerwistGlobalConfig } from "serwist";
import { NetworkOnly, Serwist } from "serwist";
import { defaultLocale, isLocale, locales, localizeHref } from "@/lib/i18n/config";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    // Injected at build time by `scripts/build-sw.mjs` with the precache manifest:
    // every `_next/static` chunk (JS, web-worker bundles, wasm), root `logo*.svg`
    // assets, and each localized `/offline` fallback document.
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

// Tools that call a live network service can never work offline. Their requests
// bypass the cache entirely so a lost connection fails loudly (surfaced to the
// user by the in-app "needs internet" dialog) instead of returning stale data.
const networkOnly: RuntimeCaching = {
  matcher: ({ url, sameOrigin }) => !sameOrigin || url.pathname.startsWith("/api/"),
  handler: new NetworkOnly(),
};

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  // Fallback documents and static assets are public, even when installed by a
  // signed-in browser. Never precache an account-specific response.
  precacheOptions: { fetchOptions: { credentials: "omit" } },
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [networkOnly, ...defaultCache],
  fallbacks: {
    entries: locales.map((locale) => ({
      url: localizeHref("/offline", locale),
      matcher: ({ request }) => {
        const prefix = new URL(request.url).pathname.split("/")[1];
        return request.destination === "document" && (isLocale(prefix) ? prefix : defaultLocale) === locale;
      },
    })),
  },
});

serwist.addEventListeners();

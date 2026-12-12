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

// Turbopack boots Web Workers via `#params=...` in the worker script URL. If a Service Worker
// intercepts that fetch (even via NetworkOnly), Chromium sets `self.location.href` to the
// returned `Response.url` (which strips the `#params` fragment) and crashes worker startup with
// "Missing worker bootstrap config". Leaving these requests unmatched lets the browser handle
// them natively with the fragment intact.
const TURBOPACK_WORKER_PATH = /\/_next\/static\/chunks\/turbopack-worker-/;

function isTurbopackWorkerRequest(url: URL, request: Request): boolean {
  return (
    TURBOPACK_WORKER_PATH.test(url.pathname) ||
    ((request.destination === "worker" || request.destination === "sharedworker") &&
      url.pathname.includes("turbopack-worker-"))
  );
}

function skipTurbopackWorkers(entry: RuntimeCaching): RuntimeCaching {
  const { matcher } = entry;
  return {
    ...entry,
    matcher: (options) => {
      if (isTurbopackWorkerRequest(options.url, options.request)) return false;
      if (typeof matcher === "function") return matcher(options);
      if (matcher instanceof RegExp) {
        const target = options.sameOrigin ? options.url.pathname + options.url.search : options.url.href;
        return matcher.test(target);
      }
      return options.url.href === matcher || options.url.pathname === matcher;
    },
  };
}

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
  runtimeCaching: [networkOnly, ...defaultCache].map(skipTurbopackWorkers),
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

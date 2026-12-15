import { expect, test, vi } from "vitest";
import nextTesting from "next/experimental/testing/server.js";

for (const environment of ["production", "development"]) {
  test(`Media ${environment} headers allow Cloudflare analytics without weakening isolation`, async () => {
    const original = process.env.NODE_ENV;
    const originalPreviewOrigin = process.env.NEXT_PUBLIC_HTML_PREVIEW_ORIGIN;
    let config;
    try {
      process.env.NODE_ENV = environment;
      delete process.env.NEXT_PUBLIC_HTML_PREVIEW_ORIGIN;
      vi.resetModules();
      config = (await import("../next.config.ts")).default;
    } finally {
      if (original === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = original;
      if (originalPreviewOrigin === undefined) delete process.env.NEXT_PUBLIC_HTML_PREVIEW_ORIGIN;
      else process.env.NEXT_PUBLIC_HTML_PREVIEW_ORIGIN = originalPreviewOrigin;
    }

    for (const path of ["/media", "/media/extract-pdf-pages"]) {
      const response = await nextTesting.unstable_getResponseFromNextConfig({
        url: `https://smarttools.lol${path}`,
        nextConfig: config,
      });
      const directives = Object.fromEntries(
        response.headers
          .get("Content-Security-Policy")
          .split(";")
          .map((directive) => {
            const [name, ...values] = directive.trim().split(/\s+/);
            return [name, values];
          }),
      );
      expect(directives["script-src"].includes("https://static.cloudflareinsights.com")).toBeTruthy();
      expect(directives["connect-src"].includes("'self'"), "automatic beacons report to /cdn-cgi/rum").toBeTruthy();
      expect(directives["script-src"].includes("'unsafe-eval'")).toBe(environment === "development");
      expect(directives["worker-src"]).toEqual(["'self'", "blob:"]);
      expect(directives["frame-src"]).toEqual(["'self'", "blob:", "https://canopy-compiler-preview.pages.dev"]);
      expect(directives["object-src"]).toEqual(["'none'"]);
      expect(directives["frame-ancestors"]).toEqual(["'none'"]);
      expect(response.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp");
      expect(response.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
      expect(response.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
    }
  });
}

test("Media headers normalize custom preview origins and ignore malformed preview origins in frame-src", async () => {
  const originalPreviewOrigin = process.env.NEXT_PUBLIC_HTML_PREVIEW_ORIGIN;
  try {
    process.env.NEXT_PUBLIC_HTML_PREVIEW_ORIGIN = "https://preview.example.dev/nested/path?x=1";
    vi.resetModules();
    const customConfig = (await import("../next.config.ts")).default;
    const customResponse = await nextTesting.unstable_getResponseFromNextConfig({
      url: "https://smarttools.lol/media",
      nextConfig: customConfig,
    });
    const customFrameSrc = customResponse.headers
      .get("Content-Security-Policy")
      .split(";")
      .map((d) => d.trim().split(/\s+/))
      .find(([name]) => name === "frame-src")
      ?.slice(1);
    expect(customFrameSrc).toEqual(["'self'", "blob:", "https://preview.example.dev"]);

    process.env.NEXT_PUBLIC_HTML_PREVIEW_ORIGIN = "not-a-valid-url";
    vi.resetModules();
    const fallbackConfig = (await import("../next.config.ts")).default;
    const fallbackResponse = await nextTesting.unstable_getResponseFromNextConfig({
      url: "https://smarttools.lol/media",
      nextConfig: fallbackConfig,
    });
    const fallbackFrameSrc = fallbackResponse.headers
      .get("Content-Security-Policy")
      .split(";")
      .map((d) => d.trim().split(/\s+/))
      .find(([name]) => name === "frame-src")
      ?.slice(1);
    expect(fallbackFrameSrc).toEqual(["'self'", "blob:"]);
  } finally {
    if (originalPreviewOrigin === undefined) delete process.env.NEXT_PUBLIC_HTML_PREVIEW_ORIGIN;
    else process.env.NEXT_PUBLIC_HTML_PREVIEW_ORIGIN = originalPreviewOrigin;
  }
});

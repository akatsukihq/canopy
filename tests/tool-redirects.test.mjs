import { expect, test } from "vitest";
import { resolveMovedToolRedirect } from "../lib/routing/toolRedirects.ts";

test("redirects moved media PDF tools to /pdf with single-hop locale preservation", () => {
  expect(resolveMovedToolRedirect("/media/merge-pdf", "")).toBe("/pdf/merge-pdf");
  expect(resolveMovedToolRedirect("/hi/media/protect-pdf", "?ref=nav")).toBe("/hi/pdf/protect-pdf?ref=nav");
  expect(resolveMovedToolRedirect("/es/media/merge-pdf", "")).toBe("/es/pdf/merge-pdf");
});

test("redirects moved devtools design tools and saved snapshots to /design", () => {
  expect(resolveMovedToolRedirect("/devtools/color-picker", "")).toBe("/design/color-picker");
  expect(resolveMovedToolRedirect("/devtools/color-picker/AbCdEf1234", "")).toBe("/design/color-picker/AbCdEf1234");
  expect(resolveMovedToolRedirect("/fr/devtools/diagram-generator/AbCdEf1234", "?v=1")).toBe(
    "/fr/design/diagram-generator/AbCdEf1234?v=1",
  );
});

test("redirects moved category queries on old suite routes", () => {
  expect(resolveMovedToolRedirect("/media", "?category=pdf-organization")).toBe("/pdf?category=pdf-organization");
  expect(resolveMovedToolRedirect("/de/devtools", "?category=color-design-tools")).toBe(
    "/de/design?category=color-design-tools",
  );
});

test("leaves unmoved tools and routes untouched", () => {
  expect(resolveMovedToolRedirect("/media/compress-image", "")).toBeNull();
  expect(resolveMovedToolRedirect("/devtools/json-formatter", "")).toBeNull();
  expect(resolveMovedToolRedirect("/pdf/merge-pdf", "")).toBeNull();
});

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";

import { collectPublicLogoEntries } from "../scripts/build-sw.mjs";

test("public precaching limits entries to lightweight root logos", () => {
  const directory = mkdtempSync(join(tmpdir(), "canopy-precache-"));
  try {
    for (const asset of [
      "logo.svg",
      "logo-dark.svg",
      "favicon.ico",
      "media/vendor/qpdf/qpdf.wasm",
      "assets/help.txt",
      "nested/logo.svg",
    ]) {
      const path = join(directory, "public", asset);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "fixture");
    }
    const entries = collectPublicLogoEntries(join(directory, "public"));
    expect(entries.map(({ url }) => url).sort()).toEqual(["/logo-dark.svg", "/logo.svg"]);
    for (const entry of entries) {
      expect(entry.revision).toMatch(/^[a-f0-9]{32}$/);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

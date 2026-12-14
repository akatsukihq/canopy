import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { locales, localizeHref } from "../lib/i18n/config.ts";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const nextStaticDir = path.join(root, ".next", "static");
const publicDir = path.join(root, "public");
const swSrc = path.join(root, "app", "sw.ts");
const swDest = path.join(publicDir, "sw.js");

const HASHED_ASSET_PATTERN = /(?:[.-][a-f0-9]{8,}\.|^[a-f0-9]{16,}\.)/i;

function md5File(filePath) {
  return createHash("md5").update(readFileSync(filePath)).digest("hex");
}

function encodePrecacheUrl(url) {
  return url.replace(/\[/g, "%5B").replace(/\]/g, "%5D").replace(/@/g, "%40");
}

function walkFiles(dir, baseDir = dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".DS_Store") continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      results.push({
        fullPath,
        relativePosix: path.relative(baseDir, fullPath).split(path.sep).join("/"),
      });
    }
  }
  return results;
}

function collectStaticEntries() {
  return walkFiles(nextStaticDir)
    .filter(({ relativePosix }) => {
      if (relativePosix.endsWith(".map")) return false;
      // Turbopack passes worker bootstrap chunks via URL `#params=...`. Returning a precached
      // Response from a Service Worker resets the worker's `location.href` to `response.url`
      // without the fragment, throwing "Missing worker bootstrap config".
      const baseName = path.posix.basename(relativePosix);
      return !baseName.startsWith("turbopack-worker-");
    })
    .map(({ fullPath, relativePosix }) => {
      const baseName = path.posix.basename(relativePosix);
      const revision = HASHED_ASSET_PATTERN.test(baseName) ? null : md5File(fullPath);
      return {
        url: encodePrecacheUrl(`/_next/static/${relativePosix}`),
        revision,
      };
    });
}

export function collectPublicLogoEntries(dir = publicDir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^logo.*\.svg$/i.test(entry.name))
    .map((entry) => ({
      url: `/${entry.name}`,
      revision: md5File(path.join(dir, entry.name)),
    }));
}

/**
 * Dynamic locale routes are not part of the static asset manifest. Cache each
 * public offline fallback with this build's asset revision so updates replace
 * HTML that references an older set of chunks.
 */
export function appendOfflineFallbacks(entries) {
  const revision = createHash("sha256").update(JSON.stringify(entries)).digest("hex");
  return [...entries, ...locales.map((locale) => ({ url: localizeHref("/offline", locale), revision }))];
}

function cleanupStaleOutputs() {
  if (!existsSync(publicDir)) return;
  for (const entry of readdirSync(publicDir)) {
    if (entry === "sw.js.map" || /^swe-worker-.*\.js(?:\.map)?$/.test(entry)) {
      rmSync(path.join(publicDir, entry), { force: true });
    }
  }
}

export async function buildServiceWorker() {
  cleanupStaleOutputs();

  const staticEntries = [...collectStaticEntries(), ...collectPublicLogoEntries()].sort((a, b) =>
    a.url.localeCompare(b.url),
  );
  const manifest = appendOfflineFallbacks(staticEntries);

  const result = await build({
    entryPoints: [swSrc],
    outfile: swDest,
    bundle: true,
    minify: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    tsconfig: path.join(root, "tsconfig.json"),
    define: {
      "self.__SW_MANIFEST": JSON.stringify(manifest),
      "process.env.NODE_ENV": '"production"',
    },
    write: false,
  });

  const output = result.outputFiles[0];
  if (!output) {
    throw new Error("esbuild produced no output for public/sw.js");
  }

  const nextBytes = Buffer.from(output.contents);
  const unchanged = existsSync(swDest) && readFileSync(swDest).equals(nextBytes);
  if (!unchanged) {
    writeFileSync(swDest, nextBytes);
  }

  console.log(`Built public/sw.js (${manifest.length} precache entries).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildServiceWorker();
}

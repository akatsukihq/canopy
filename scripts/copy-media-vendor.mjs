import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

async function copyIfChanged(src, dest) {
  const [srcStat, destStat] = await Promise.all([stat(src), stat(dest).catch(() => null)]);
  if (destStat && destStat.size === srcStat.size) {
    const [srcBuf, destBuf] = await Promise.all([readFile(src), readFile(dest)]);
    if (srcBuf.equals(destBuf)) return;
  }
  await copyFile(src, dest);
}

async function writeIfChanged(dest, content) {
  const existing = await readFile(dest, "utf8").catch(() => null);
  if (existing === content) return;
  await writeFile(dest, content);
}

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const qpdfRoot = dirname(fileURLToPath(import.meta.resolve("qpdf-wasm")));
const heicRoot = dirname(fileURLToPath(import.meta.resolve("heic-to")));
const qpdfTarget = join(appRoot, "public/media/vendor/qpdf");
const licenseTarget = join(appRoot, "public/media/vendor/licenses");

await Promise.all([mkdir(qpdfTarget, { recursive: true }), mkdir(licenseTarget, { recursive: true })]);
await Promise.all([
  copyIfChanged(join(qpdfRoot, "qpdf.js"), join(qpdfTarget, "qpdf.js")),
  copyIfChanged(join(qpdfRoot, "qpdf.wasm"), join(qpdfTarget, "qpdf.wasm")),
  copyIfChanged(join(heicRoot, "../LICENSE"), join(licenseTarget, "heic-to-LGPL-3.0.txt")),
]);

// SQLite WASM for the SQL compiler page. The versioned folder busts the
// immutable cache on upgrade; tools/sql-compiler/script.ts names the same path.
const sqliteRoot = dirname(fileURLToPath(import.meta.resolve("@sqlite.org/sqlite-wasm/package.json")));
const { version: sqliteVersion } = JSON.parse(await readFile(join(sqliteRoot, "package.json"), "utf8"));
const sqliteTarget = join(appRoot, "public/code/vendor/sqlite", sqliteVersion);

await mkdir(sqliteTarget, { recursive: true });
await Promise.all([
  copyIfChanged(join(sqliteRoot, "dist/index.mjs"), join(sqliteTarget, "index.mjs")),
  copyIfChanged(join(sqliteRoot, "dist/sqlite3.wasm"), join(sqliteTarget, "sqlite3.wasm")),
  // The package ships no LICENSE file; record its declared terms beside the binary.
  writeIfChanged(
    join(sqliteTarget, "LICENSE.txt"),
    "@sqlite.org/sqlite-wasm " +
      sqliteVersion +
      "\nLicense: Apache-2.0 (https://github.com/sqlite/sqlite-wasm/blob/main/LICENSE)\nSQLite itself is in the public domain (https://sqlite.org/copyright.html).\n",
  ),
]);

// PGlite (PostgreSQL as WASM) for the SQL compiler's PostgreSQL engine. Only the browser ESM
// build and the assets it loads by relative URL; tools/sql-compiler/script.ts names the same path.
// package.json is not exported; the main entry is dist/index.js.
const pgliteRoot = dirname(dirname(fileURLToPath(import.meta.resolve("@electric-sql/pglite"))));
const { version: pgliteVersion } = JSON.parse(await readFile(join(pgliteRoot, "package.json"), "utf8"));
const pgliteTarget = join(appRoot, "public/code/vendor/pglite", pgliteVersion);
const pgliteFiles = (await readdir(join(pgliteRoot, "dist"))).filter((name) => /\.(?:js|wasm|data)$/.test(name));
await mkdir(pgliteTarget, { recursive: true });
await Promise.all([
  ...pgliteFiles.map((name) => copyIfChanged(join(pgliteRoot, "dist", name), join(pgliteTarget, name))),
  copyIfChanged(join(pgliteRoot, "LICENSE"), join(pgliteTarget, "LICENSE.txt")),
]);

// TypeScript standard-library declarations for the JS/TS editor's language-service worker,
// bundled into one JSON file so the worker needs a single same-origin request.
const tsRoot = dirname(fileURLToPath(import.meta.resolve("typescript-browser/package.json")));
const { version: tsVersion } = JSON.parse(await readFile(join(tsRoot, "package.json"), "utf8"));
const tsTarget = join(appRoot, "public/code/vendor/typescript", tsVersion);
const tsLibNames = (await readdir(join(tsRoot, "lib"))).filter((name) =>
  /^lib\.(?:es5|es20(?:1[5-9]|2[0-3])(?:\.(?!full)[\w.]+)?|decorators(?:\.legacy)?)\.d\.ts$/.test(name),
);
const tsLibs = Object.fromEntries(
  await Promise.all(tsLibNames.map(async (name) => [name, await readFile(join(tsRoot, "lib", name), "utf8")])),
);
await mkdir(tsTarget, { recursive: true });
await writeIfChanged(join(tsTarget, "lib.json"), JSON.stringify(tsLibs));

// Heavy browser-runtime assets (FFmpeg ~32 MB, Tesseract ~13 MB) are served from R2 when
// NEXT_PUBLIC_MEDIA_VENDOR_ORIGIN is configured, so skip bundling them into the app container.
const remoteMediaVendorOrigin = (process.env.NEXT_PUBLIC_MEDIA_VENDOR_ORIGIN ?? "").trim();
const ffmpegTarget = join(appRoot, "public/media/vendor/ffmpeg");
const tesseractTarget = join(appRoot, "public/media/vendor/tesseract");

if (remoteMediaVendorOrigin) {
  await Promise.all([
    rm(ffmpegTarget, { recursive: true, force: true }),
    rm(tesseractTarget, { recursive: true, force: true }),
  ]);
} else {
  // FFmpeg multi-threaded core WASM for local video/audio tools.
  const ffmpegCoreEsmDir = dirname(fileURLToPath(import.meta.resolve("@ffmpeg/core-mt")));
  await mkdir(ffmpegTarget, { recursive: true });
  await Promise.all([
    copyIfChanged(join(ffmpegCoreEsmDir, "ffmpeg-core.js"), join(ffmpegTarget, "ffmpeg-core.js")),
    copyIfChanged(join(ffmpegCoreEsmDir, "ffmpeg-core.wasm"), join(ffmpegTarget, "ffmpeg-core.wasm")),
    copyIfChanged(join(ffmpegCoreEsmDir, "ffmpeg-core.worker.js"), join(ffmpegTarget, "ffmpeg-core.worker.js")),
  ]);

  // Tesseract OCR worker, WASM cores, and English traineddata (fast 4.0.0) for local OCR.
  const tesseractRoot = join(appRoot, "node_modules/tesseract.js");
  const tesseractCoreRoot = join(appRoot, "node_modules/tesseract.js-core");
  const tesseractEngRoot = join(appRoot, "node_modules/@tesseract.js-data/eng");
  const tesseractCoreTarget = join(tesseractTarget, "core");
  const tesseractLangTarget = join(tesseractTarget, "lang");
  await Promise.all([mkdir(tesseractCoreTarget, { recursive: true }), mkdir(tesseractLangTarget, { recursive: true })]);
  const tesseractCoreFiles = (await readdir(tesseractCoreRoot)).filter((name) =>
    /^tesseract-core.*\.(?:js|wasm)$/.test(name),
  );
  await Promise.all([
    copyIfChanged(join(tesseractRoot, "dist/worker.min.js"), join(tesseractTarget, "worker.min.js")),
    ...tesseractCoreFiles.map((name) => copyIfChanged(join(tesseractCoreRoot, name), join(tesseractCoreTarget, name))),
    copyIfChanged(join(tesseractEngRoot, "4.0.0/eng.traineddata.gz"), join(tesseractLangTarget, "eng.traineddata.gz")),
  ]);
}

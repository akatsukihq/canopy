import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const outRoot = join(appRoot, ".r2-vendor/media/vendor");

const TESSERACT_LANGUAGES = ["eng", "hin", "spa", "fra", "deu", "por", "ara", "chi_sim", "jpn", "rus"];
const IMGLY_REQUIRED_RESOURCES = [
  "/onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm",
  "/onnxruntime-web/ort-wasm-simd-threaded.wasm",
  "/onnxruntime-web/ort-wasm-simd-threaded.jsep.mjs",
  "/onnxruntime-web/ort-wasm-simd-threaded.mjs",
  "/models/isnet_quint8",
];

function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function copyIfChanged(src, dest) {
  const [srcStat, destStat] = await Promise.all([stat(src), stat(dest).catch(() => null)]);
  if (destStat && destStat.size === srcStat.size) {
    const [srcBuf, destBuf] = await Promise.all([readFile(src), readFile(dest)]);
    if (srcBuf.equals(destBuf)) return;
  }
  await copyFile(src, dest);
}

async function downloadFile(url, dest, expectedSha256 = null) {
  const existing = await readFile(dest).catch(() => null);
  if (existing && existing.byteLength > 0) {
    if (!expectedSha256 || sha256Hex(existing) === expectedSha256) {
      return { bytes: existing.byteLength, cached: true };
    }
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download ${url} (${response.status} ${response.statusText})`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (expectedSha256) {
    const actual = sha256Hex(buffer);
    if (actual !== expectedSha256) {
      throw new Error(`SHA-256 mismatch for ${url}: expected ${expectedSha256}, got ${actual}`);
    }
  }
  await writeFile(dest, buffer);
  return { bytes: buffer.byteLength, cached: false };
}

async function runPool(items, concurrency, worker) {
  const queue = [...items];
  const results = [];
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      if (item !== undefined) {
        results.push(await worker(item));
      }
    }
  });
  await Promise.all(runners);
  return results;
}

async function summarizeTree(dir) {
  let files = 0;
  let bytes = 0;
  async function walk(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        files += 1;
        bytes += (await stat(full)).size;
      }
    }
  }
  await walk(dir);
  return { files, bytes };
}

console.log("Staging Cloudflare R2 vendor assets into .r2-vendor/media/vendor/ ...");

// 1. FFmpeg multi-threaded core (~32 MB)
const ffmpegCoreEsmDir = dirname(fileURLToPath(import.meta.resolve("@ffmpeg/core-mt")));
const ffmpegOut = join(outRoot, "ffmpeg");
await mkdir(ffmpegOut, { recursive: true });
await Promise.all([
  copyIfChanged(join(ffmpegCoreEsmDir, "ffmpeg-core.js"), join(ffmpegOut, "ffmpeg-core.js")),
  copyIfChanged(join(ffmpegCoreEsmDir, "ffmpeg-core.wasm"), join(ffmpegOut, "ffmpeg-core.wasm")),
  copyIfChanged(join(ffmpegCoreEsmDir, "ffmpeg-core.worker.js"), join(ffmpegOut, "ffmpeg-core.worker.js")),
]);
console.log("  [1/3] FFmpeg core staged.");

// 2. Tesseract OCR worker + WASM cores + all 10 language packs
const tesseractRoot = join(appRoot, "node_modules/tesseract.js");
const tesseractCoreRoot = join(appRoot, "node_modules/tesseract.js-core");
const tesseractEngRoot = join(appRoot, "node_modules/@tesseract.js-data/eng");
const tesseractOut = join(outRoot, "tesseract");
const tesseractCoreOut = join(tesseractOut, "core");
const tesseractLangOut = join(tesseractOut, "lang");
await Promise.all([mkdir(tesseractCoreOut, { recursive: true }), mkdir(tesseractLangOut, { recursive: true })]);

const tesseractCoreFiles = (await readdir(tesseractCoreRoot)).filter((name) =>
  /^tesseract-core.*\.(?:js|wasm)$/.test(name),
);
await Promise.all([
  copyIfChanged(join(tesseractRoot, "dist/worker.min.js"), join(tesseractOut, "worker.min.js")),
  ...tesseractCoreFiles.map((name) => copyIfChanged(join(tesseractCoreRoot, name), join(tesseractCoreOut, name))),
  copyIfChanged(join(tesseractEngRoot, "4.0.0/eng.traineddata.gz"), join(tesseractLangOut, "eng.traineddata.gz")),
]);

const remoteLangs = TESSERACT_LANGUAGES.filter((lang) => lang !== "eng");
await runPool(remoteLangs, 4, async (lang) => {
  const url = `https://cdn.jsdelivr.net/npm/@tesseract.js-data/${lang}@1.0.0/4.0.0/${lang}.traineddata.gz`;
  const dest = join(tesseractLangOut, `${lang}.traineddata.gz`);
  const { cached } = await downloadFile(url, dest);
  console.log(`        tesseract lang/${lang}.traineddata.gz (${cached ? "cached" : "downloaded"})`);
});
console.log("  [2/3] Tesseract worker, cores & 10 language packs staged.");

// 3. @imgly/background-removal ONNX WASM + isnet_quint8 model shards (verified by SHA-256)
const imglyPkg = JSON.parse(
  await readFile(join(appRoot, "node_modules/@imgly/background-removal/package.json"), "utf8"),
);
const imglyVersion = imglyPkg.version;
const imglyBaseUrl = `https://staticimgly.com/@imgly/background-removal-data/${imglyVersion}/dist/`;
const bgOut = join(outRoot, "bg-removal");
await mkdir(bgOut, { recursive: true });

const resourcesRes = await fetch(`${imglyBaseUrl}resources.json`);
if (!resourcesRes.ok) {
  throw new Error(`Failed to fetch ${imglyBaseUrl}resources.json (${resourcesRes.status})`);
}
const resourcesJson = await resourcesRes.json();
await writeFile(join(bgOut, "resources.json"), JSON.stringify(resourcesJson, null, 2));

const chunksToFetch = [];
for (const key of IMGLY_REQUIRED_RESOURCES) {
  const entry = resourcesJson[key];
  if (!entry || !Array.isArray(entry.chunks)) {
    throw new Error(
      `Expected resource "${key}" missing from @imgly/background-removal-data@${imglyVersion} resources.json`,
    );
  }
  for (const chunk of entry.chunks) {
    chunksToFetch.push({ name: chunk.name, hash: chunk.hash });
  }
}

let downloadedChunks = 0;
await runPool(chunksToFetch, 6, async ({ name, hash }) => {
  const { cached } = await downloadFile(`${imglyBaseUrl}${name}`, join(bgOut, name), hash);
  if (!cached) downloadedChunks += 1;
});
console.log(
  `  [3/3] Background removal (@imgly@${imglyVersion} isnet_quint8 + ONNX) staged (${chunksToFetch.length} chunks, ${downloadedChunks} downloaded, SHA-256 verified).`,
);

const summary = await summarizeTree(outRoot);
const totalMb = (summary.bytes / (1024 * 1024)).toFixed(1);
console.log(`\nReady: .r2-vendor/media/vendor/ (${summary.files} files, ${totalMb} MB)`);
console.log("Upload the entire `.r2-vendor/media/` folder to the root of your R2 bucket so objects live at:");
console.log("  https://assets.smarttools.lol/media/vendor/ffmpeg/...");
console.log("  https://assets.smarttools.lol/media/vendor/tesseract/...");
console.log("  https://assets.smarttools.lol/media/vendor/bg-removal/...");

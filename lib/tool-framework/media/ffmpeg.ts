import { FFmpeg } from "@ffmpeg/ffmpeg";
import { mediaVendorUrl } from "./vendorOrigin.ts";

let ffmpegInstance: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;

async function fetchAsBlobUrl(url: string, mimeType: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Unable to load local media engine asset (${response.status}).`);
  }
  const blob = await response.blob();
  return URL.createObjectURL(new Blob([blob], { type: mimeType }));
}

export async function getLoadedFfmpeg(onStatus?: (message: string) => void): Promise<FFmpeg> {
  if (ffmpegInstance?.loaded) return ffmpegInstance;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    if (
      typeof globalThis.crossOriginIsolated !== "boolean" ||
      !globalThis.crossOriginIsolated ||
      typeof SharedArrayBuffer === "undefined"
    ) {
      throw new Error(
        "Local video/audio processing requires a cross-origin-isolated browser tab. Reload the page and try again.",
      );
    }
    onStatus?.("Loading local media engine (cached after first use)…");
    const instance = new FFmpeg();
    const [coreURL, wasmURL, workerURL] = await Promise.all([
      fetchAsBlobUrl(mediaVendorUrl("ffmpeg/ffmpeg-core.js"), "text/javascript"),
      fetchAsBlobUrl(mediaVendorUrl("ffmpeg/ffmpeg-core.wasm"), "application/wasm"),
      fetchAsBlobUrl(mediaVendorUrl("ffmpeg/ffmpeg-core.worker.js"), "text/javascript"),
    ]);
    await instance.load({ coreURL, wasmURL, workerURL });
    ffmpegInstance = instance;
    return instance;
  })().catch((err) => {
    loadPromise = null;
    ffmpegInstance = null;
    throw err;
  });

  return loadPromise;
}

export async function runFfmpegJob(options: {
  inputBytes: Uint8Array;
  inputExt: string;
  outputExt: string;
  args: (inputPath: string, outputPath: string) => string[];
  onProgress?: (ratio: number) => void;
  onStatus?: (message: string) => void;
  signal?: AbortSignal;
}): Promise<Uint8Array> {
  options.signal?.throwIfAborted();
  const ffmpeg = await getLoadedFfmpeg(options.onStatus);
  options.signal?.throwIfAborted();

  const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const safeIn = options.inputExt.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
  const safeOut = options.outputExt.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
  const inputPath = `in_${id}.${safeIn}`;
  const outputPath = `out_${id}.${safeOut}`;

  const progressHandler = ({ progress }: { progress: number }) => {
    if (Number.isFinite(progress)) {
      options.onProgress?.(Math.max(0, Math.min(1, progress)));
    }
  };

  ffmpeg.on("progress", progressHandler);
  try {
    await ffmpeg.writeFile(inputPath, options.inputBytes);
    options.signal?.throwIfAborted();
    options.onStatus?.("Processing media locally…");
    const exitCode = await ffmpeg.exec(options.args(inputPath, outputPath));
    if (exitCode !== 0) {
      throw new Error(`Media processing failed with exit code ${exitCode}.`);
    }
    const output = await ffmpeg.readFile(outputPath);
    if (!(output instanceof Uint8Array) || output.byteLength === 0) {
      throw new Error("Media processing produced an empty output file.");
    }
    return output;
  } finally {
    ffmpeg.off("progress", progressHandler);
    await Promise.allSettled([ffmpeg.deleteFile(inputPath), ffmpeg.deleteFile(outputPath)]);
  }
}

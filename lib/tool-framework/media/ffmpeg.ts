import { mediaVendorUrl } from "./vendorOrigin.ts";

export type FfmpegProgressEvent = { readonly progress: number };
export type FfmpegLogEvent = { readonly message: string };
export type FfmpegProgressHandler = (event: FfmpegProgressEvent) => void;
export type FfmpegLogHandler = (event: FfmpegLogEvent) => void;

export type FfmpegCommandOptions = {
  readonly signal?: AbortSignal;
};

export interface LocalFfmpegClient {
  readonly loaded: boolean;
  on(event: "progress", handler: FfmpegProgressHandler): void;
  on(event: "log", handler: FfmpegLogHandler): void;
  off(event: "progress", handler: FfmpegProgressHandler): void;
  off(event: "log", handler: FfmpegLogHandler): void;
  writeFile(path: string, data: Uint8Array, options?: FfmpegCommandOptions): Promise<void>;
  exec(args: string[], timeout?: number, options?: FfmpegCommandOptions): Promise<number>;
  readFile(path: string, encoding?: string, options?: FfmpegCommandOptions): Promise<Uint8Array>;
  deleteFile(path: string, options?: FfmpegCommandOptions): Promise<void>;
  terminate(): void;
}

type PendingRequest = {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
  readonly cleanupAbort?: () => void;
};

type WorkerResponseMessage =
  | { readonly type: "PROGRESS"; readonly progress: number }
  | { readonly type: "LOG"; readonly message: string }
  | { readonly id: number; readonly type: "OK"; readonly data: unknown }
  | { readonly id: number; readonly type: "ERROR"; readonly error: string };

const MAX_JOB_LOG_LINES = 15;

/**
 * Forces single-threaded decoding, filtering, and encoding so `@ffmpeg/core-mt`
 * never deadlocks on Chromium's nested-worker pthread `Atomics.wait` pool.
 *
 * FFmpeg applies `-threads` per file (input options before each `-i`, output
 * options before the final output path) and filter threads globally. Any
 * explicit `-threads` / `-filter_threads` / `-filter_complex_threads` options
 * already provided by the caller are preserved.
 */
export function withSafeThreadArgs(args: readonly string[]): string[] {
  if (!args.includes("-i")) {
    return [...args];
  }

  const result: string[] = [];
  if (!args.includes("-filter_threads")) {
    result.push("-filter_threads", "1");
  }
  if (!args.includes("-filter_complex_threads")) {
    result.push("-filter_complex_threads", "1");
  }

  let hasThreadsInSection = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (/^-threads(?::|$)/.test(arg)) {
      hasThreadsInSection = true;
      result.push(arg);
      if (index + 1 < args.length) {
        index += 1;
        result.push(args[index]);
      }
      continue;
    }

    if (arg === "-i" && index + 1 < args.length) {
      if (!hasThreadsInSection) {
        result.push("-threads", "1");
      }
      result.push("-i", args[index + 1]);
      index += 1;
      hasThreadsInSection = false;
      continue;
    }

    result.push(arg);
  }

  if (result.length >= 2 && !hasThreadsInSection) {
    const lastArg = result[result.length - 1];
    const prevArg = result[result.length - 2];
    if (lastArg && !lastArg.startsWith("-") && prevArg !== "-i") {
      result.splice(result.length - 1, 0, "-threads", "1");
    }
  }

  return result;
}

/**
 * Self-contained ESM worker script loaded via a `blob:` URL.
 *
 * Keeping this as a plain string bypasses bundler worker transforms (Next.js
 * Turbopack rewrites dynamic `import(coreURL)` inside `@ffmpeg/ffmpeg`'s own
 * worker wrapper into a throwing `MODULE_NOT_FOUND` stub) and avoids service
 * worker `#params` stripping.
 */
const INLINE_WORKER_SOURCE = `
let core = null;

self.onmessage = async (event) => {
  const { id, type, payload } = event.data;
  try {
    if (type !== "LOAD" && !core) {
      throw new Error("Local media engine is not loaded.");
    }
    switch (type) {
      case "LOAD": {
        const mod = await import(payload.coreURL);
        const createFFmpegCore = mod.default || mod;
        if (typeof createFFmpegCore !== "function") {
          throw new Error("Unable to initialize local media engine.");
        }
        const config = btoa(
          JSON.stringify({
            wasmURL: payload.wasmURL,
            workerURL: payload.workerURL,
          }),
        );
        core = await createFFmpegCore({
          mainScriptUrlOrBlob: payload.coreURL + "#" + config,
        });
        core.setProgress((data) => {
          const progress = typeof data === "number" ? data : data?.progress;
          if (typeof progress === "number" && Number.isFinite(progress)) {
            self.postMessage({ type: "PROGRESS", progress });
          }
        });
        core.setLogger((data) => {
          const message = typeof data === "string" ? data : data?.message;
          if (typeof message === "string" && message) {
            self.postMessage({ type: "LOG", message });
          }
        });
        self.postMessage({ id, type: "OK", data: true });
        return;
      }
      case "WRITE_FILE": {
        const bytes = payload.data instanceof Uint8Array ? payload.data : new Uint8Array(payload.data);
        core.FS.writeFile(payload.path, bytes);
        self.postMessage({ id, type: "OK", data: true });
        return;
      }
      case "EXEC": {
        if (typeof core.setTimeout === "function") {
          core.setTimeout(typeof payload.timeout === "number" ? payload.timeout : -1);
        }
        core.exec(...payload.args);
        const ret = core.ret;
        core.reset();
        self.postMessage({ id, type: "OK", data: ret });
        return;
      }
      case "READ_FILE": {
        const raw = core.FS.readFile(payload.path);
        const copy = new Uint8Array(raw.byteLength);
        copy.set(raw);
        self.postMessage({ id, type: "OK", data: copy }, [copy.buffer]);
        return;
      }
      case "DELETE_FILE": {
        try {
          core.FS.unlink(payload.path);
        } catch {
          // Ignore missing files during cleanup.
        }
        self.postMessage({ id, type: "OK", data: true });
        return;
      }
      default:
        throw new Error("Unsupported media worker command.");
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ id, type: "ERROR", error: message });
  }
};
`;

function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) {
    if (signal.reason.name === "AbortError") return signal.reason;
  }
  const error = new Error("Media processing was cancelled.");
  error.name = "AbortError";
  return error;
}

function sanitizeDiagnosticHint(logs: readonly string[]): string | null {
  for (let index = logs.length - 1; index >= 0; index -= 1) {
    const line = logs[index].trim();
    if (!line) continue;
    if (/invalid|error|failed|unsupported|does not contain|no such|not divisible|cannot/i.test(line)) {
      const cleaned = line
        .replace(/\b(?:ffmpeg|ffprobe|libav\w*|wasm|webassembly)\b/gi, "media engine")
        .replace(/\b(?:in|out)_[a-z0-9_]+\.[a-z0-9]+\b/gi, "file")
        .replace(/^\[[^\]]+\]\s*/, "")
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned && cleaned.length <= 160 && !/ffmpeg|wasm|webassembly/i.test(cleaned)) {
        return cleaned;
      }
    }
  }
  return null;
}

async function fetchAsBlobUrl(url: string, mimeType: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Unable to load local media engine asset (${response.status}).`);
  }
  const blob = await response.blob();
  return URL.createObjectURL(new Blob([blob], { type: mimeType }));
}

function revokeUrls(urls: readonly string[]): void {
  for (const url of urls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore cleanup failures.
    }
  }
}

class InlineFfmpegWorkerClient implements LocalFfmpegClient {
  private worker: Worker | null;
  private readonly blobUrls: string[];
  private readonly pending = new Map<number, PendingRequest>();
  private readonly progressListeners = new Set<FfmpegProgressHandler>();
  private readonly logListeners = new Set<FfmpegLogHandler>();
  private readonly onDestroy: (client: InlineFfmpegWorkerClient) => void;
  private nextId = 1;
  private isLoaded = false;
  private destroyed = false;

  constructor(worker: Worker, blobUrls: string[], onDestroy: (client: InlineFfmpegWorkerClient) => void) {
    this.worker = worker;
    this.blobUrls = blobUrls;
    this.onDestroy = onDestroy;

    worker.onmessage = (event: MessageEvent<WorkerResponseMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "PROGRESS") {
        for (const handler of this.progressListeners) {
          handler({ progress: msg.progress });
        }
        return;
      }
      if (msg.type === "LOG") {
        for (const handler of this.logListeners) {
          handler({ message: msg.message });
        }
        return;
      }

      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      entry.cleanupAbort?.();

      if (msg.type === "OK") {
        entry.resolve(msg.data);
      } else {
        entry.reject(new Error(msg.error || "Local media engine command failed."));
      }
    };

    worker.onerror = () => {
      this.destroy(new Error("Local media engine stopped unexpectedly. Please try again."));
    };

    worker.onmessageerror = () => {
      this.destroy(new Error("Local media engine returned an unreadable message. Please try again."));
    };
  }

  get loaded(): boolean {
    return this.isLoaded && !this.destroyed && this.worker !== null;
  }

  on(event: "progress", handler: FfmpegProgressHandler): void;
  on(event: "log", handler: FfmpegLogHandler): void;
  on(event: "progress" | "log", handler: FfmpegProgressHandler | FfmpegLogHandler): void {
    if (event === "progress") {
      this.progressListeners.add(handler as FfmpegProgressHandler);
    } else {
      this.logListeners.add(handler as FfmpegLogHandler);
    }
  }

  off(event: "progress", handler: FfmpegProgressHandler): void;
  off(event: "log", handler: FfmpegLogHandler): void;
  off(event: "progress" | "log", handler: FfmpegProgressHandler | FfmpegLogHandler): void {
    if (event === "progress") {
      this.progressListeners.delete(handler as FfmpegProgressHandler);
    } else {
      this.logListeners.delete(handler as FfmpegLogHandler);
    }
  }

  async load(coreURL: string, wasmURL: string, workerURL: string, signal?: AbortSignal): Promise<void> {
    await this.send("LOAD", { coreURL, wasmURL, workerURL }, undefined, signal);
    this.isLoaded = true;
  }

  async writeFile(path: string, data: Uint8Array, options?: FfmpegCommandOptions): Promise<void> {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    await this.send("WRITE_FILE", { path, data: copy }, [copy.buffer], options?.signal);
  }

  async exec(args: string[], timeout = -1, options?: FfmpegCommandOptions): Promise<number> {
    const safeArgs = withSafeThreadArgs(args);
    const result = await this.send("EXEC", { args: safeArgs, timeout }, undefined, options?.signal);
    return typeof result === "number" ? result : 1;
  }

  async readFile(path: string, _encoding?: string, options?: FfmpegCommandOptions): Promise<Uint8Array> {
    const result = await this.send("READ_FILE", { path }, undefined, options?.signal);
    return result instanceof Uint8Array ? result : new Uint8Array(0);
  }

  async deleteFile(path: string, options?: FfmpegCommandOptions): Promise<void> {
    if (this.destroyed || !this.worker) return;
    await this.send("DELETE_FILE", { path }, undefined, options?.signal);
  }

  terminate(): void {
    this.destroy(createAbortError());
  }

  private send(
    type: string,
    payload: Record<string, unknown>,
    transfer?: Transferable[],
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (signal?.aborted) {
      return Promise.reject(createAbortError(signal));
    }
    if (this.destroyed || !this.worker) {
      return Promise.reject(new Error("Local media engine is unavailable. Please try again."));
    }

    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      let cleanupAbort: (() => void) | undefined;
      if (signal) {
        const onAbort = () => {
          this.destroy(createAbortError(signal));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        cleanupAbort = () => signal.removeEventListener("abort", onAbort);
      }

      this.pending.set(id, { resolve, reject, cleanupAbort });
      try {
        if (transfer && transfer.length > 0) {
          this.worker!.postMessage({ id, type, payload }, transfer);
        } else {
          this.worker!.postMessage({ id, type, payload });
        }
      } catch (err) {
        this.pending.delete(id);
        cleanupAbort?.();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private destroy(reason: Error): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.isLoaded = false;

    const worker = this.worker;
    this.worker = null;
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      try {
        worker.terminate();
      } catch {
        // Ignore termination failures.
      }
    }

    revokeUrls(this.blobUrls);
    this.onDestroy(this);

    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const entry of pending) {
      entry.cleanupAbort?.();
      entry.reject(reason);
    }

    this.progressListeners.clear();
    this.logListeners.clear();
  }
}

let activeClient: InlineFfmpegWorkerClient | null = null;
let loadPromise: Promise<InlineFfmpegWorkerClient> | null = null;
let jobQueue: Promise<void> = Promise.resolve();

function clearSingleton(client: InlineFfmpegWorkerClient): void {
  if (activeClient === client) {
    activeClient = null;
  }
  loadPromise = null;
}

function enqueueJob<T>(task: () => Promise<T>): Promise<T> {
  const run = jobQueue.then(task, task);
  jobQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Terminates any cached local media worker and releases its blob URLs. */
export function resetFfmpegClient(): void {
  const current = activeClient;
  activeClient = null;
  loadPromise = null;
  current?.terminate();
}

export async function getLoadedFfmpeg(
  onStatus?: (message: string) => void,
  signal?: AbortSignal,
): Promise<LocalFfmpegClient> {
  signal?.throwIfAborted();
  if (activeClient?.loaded) return activeClient;

  if (!loadPromise) {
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

      const createdUrls: string[] = [];
      let client: InlineFfmpegWorkerClient | null = null;
      try {
        const [coreURL, wasmURL, workerURL] = await Promise.all([
          fetchAsBlobUrl(mediaVendorUrl("ffmpeg/ffmpeg-core.js"), "text/javascript", signal),
          fetchAsBlobUrl(mediaVendorUrl("ffmpeg/ffmpeg-core.wasm"), "application/wasm", signal),
          fetchAsBlobUrl(mediaVendorUrl("ffmpeg/ffmpeg-core.worker.js"), "text/javascript", signal),
        ]);
        createdUrls.push(coreURL, wasmURL, workerURL);

        const workerScriptUrl = URL.createObjectURL(new Blob([INLINE_WORKER_SOURCE], { type: "text/javascript" }));
        createdUrls.push(workerScriptUrl);

        const worker = new Worker(workerScriptUrl, { type: "module" });
        client = new InlineFfmpegWorkerClient(worker, createdUrls, clearSingleton);
        await client.load(coreURL, wasmURL, workerURL, signal);
        activeClient = client;
        return client;
      } catch (err) {
        if (client) {
          client.terminate();
        } else {
          revokeUrls(createdUrls);
        }
        loadPromise = null;
        activeClient = null;
        throw err;
      }
    })();
  }

  if (!signal) return loadPromise;

  return new Promise<InlineFfmpegWorkerClient>((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError(signal));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    loadPromise!.then(
      (client) => {
        signal.removeEventListener("abort", onAbort);
        resolve(client);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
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
  return enqueueJob(async () => {
    options.signal?.throwIfAborted();
    const ffmpeg = await getLoadedFfmpeg(options.onStatus, options.signal);
    options.signal?.throwIfAborted();

    const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const safeIn = options.inputExt.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
    const safeOut = options.outputExt.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
    const inputPath = `in_${id}.${safeIn}`;
    const outputPath = `out_${id}.${safeOut}`;

    const recentLogs: string[] = [];
    const progressHandler: FfmpegProgressHandler = ({ progress }) => {
      if (Number.isFinite(progress)) {
        options.onProgress?.(Math.max(0, Math.min(1, progress)));
      }
    };
    const logHandler: FfmpegLogHandler = ({ message }) => {
      recentLogs.push(message);
      if (recentLogs.length > MAX_JOB_LOG_LINES) {
        recentLogs.shift();
      }
    };

    ffmpeg.on("progress", progressHandler);
    ffmpeg.on("log", logHandler);
    try {
      await ffmpeg.writeFile(inputPath, options.inputBytes, { signal: options.signal });
      options.signal?.throwIfAborted();
      options.onStatus?.("Processing media locally…");
      const safeArgs = withSafeThreadArgs(options.args(inputPath, outputPath));
      const exitCode = await ffmpeg.exec(safeArgs, -1, {
        signal: options.signal,
      });
      if (exitCode !== 0) {
        if (typeof process !== "undefined" && process.env?.NODE_ENV !== "production" && recentLogs.length > 0) {
          console.warn("[local-media] processing exited with code", exitCode, "\n" + recentLogs.join("\n"));
        }
        const hint = sanitizeDiagnosticHint(recentLogs);
        throw new Error(
          hint ? `Media processing failed (${hint}).` : `Media processing failed with exit code ${exitCode}.`,
        );
      }
      const output = await ffmpeg.readFile(outputPath, undefined, { signal: options.signal });
      if (!(output instanceof Uint8Array) || output.byteLength === 0) {
        throw new Error("Media processing produced an empty output file.");
      }
      return output;
    } finally {
      ffmpeg.off("progress", progressHandler);
      ffmpeg.off("log", logHandler);
      if (ffmpeg.loaded) {
        await Promise.allSettled([ffmpeg.deleteFile(inputPath), ffmpeg.deleteFile(outputPath)]);
      }
    }
  });
}

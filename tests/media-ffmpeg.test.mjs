import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  getLoadedFfmpeg,
  resetFfmpegClient,
  runFfmpegJob,
  withSafeThreadArgs,
} from "../lib/tool-framework/media/ffmpeg.ts";

class MockWorker {
  static instances = [];
  static handler = null;

  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
    this.terminated = false;
    this.messages = [];
    MockWorker.instances.push(this);
  }

  postMessage(message) {
    this.messages.push(message);
    if (MockWorker.handler) {
      MockWorker.handler(this, message);
    }
  }

  terminate() {
    this.terminated = true;
  }

  emitMessage(data) {
    this.onmessage?.({ data });
  }

  emitError() {
    this.onerror?.(new Event("error"));
  }
}

const originalWorker = globalThis.Worker;
const originalFetch = globalThis.fetch;
const originalCrossOriginIsolated = Object.getOwnPropertyDescriptor(globalThis, "crossOriginIsolated");
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

let createdBlobs = [];
let revokedUrls = [];
let urlCounter = 0;

function installBrowserMocks() {
  MockWorker.instances = [];
  MockWorker.handler = null;
  createdBlobs = [];
  revokedUrls = [];
  urlCounter = 0;

  Object.defineProperty(globalThis, "crossOriginIsolated", {
    configurable: true,
    writable: true,
    value: true,
  });

  globalThis.Worker = MockWorker;
  globalThis.fetch = vi.fn(async (url) => ({
    ok: true,
    status: 200,
    blob: async () => new Blob([`asset:${String(url)}`]),
  }));

  URL.createObjectURL = vi.fn((blob) => {
    urlCounter += 1;
    const url = `blob:mock-${urlCounter}`;
    createdBlobs.push({ url, blob });
    return url;
  });

  URL.revokeObjectURL = vi.fn((url) => {
    revokedUrls.push(url);
  });
}

function defaultWorkerHandler(worker, msg) {
  const { id, type, payload } = msg;
  queueMicrotask(() => {
    if (worker.terminated) return;
    if (type === "LOAD") {
      worker.emitMessage({ id, type: "OK", data: true });
      return;
    }
    if (type === "WRITE_FILE" || type === "DELETE_FILE") {
      worker.emitMessage({ id, type: "OK", data: true });
      return;
    }
    if (type === "EXEC") {
      worker.emitMessage({ type: "LOG", message: `Running ${payload.args.join(" ")}` });
      worker.emitMessage({ type: "PROGRESS", progress: 0.5 });
      worker.emitMessage({ type: "PROGRESS", progress: 1 });
      worker.emitMessage({ id, type: "OK", data: 0 });
      return;
    }
    if (type === "READ_FILE") {
      worker.emitMessage({ id, type: "OK", data: new Uint8Array([71, 73, 70, 56, 57, 97]) });
    }
  });
}

beforeEach(() => {
  resetFfmpegClient();
  installBrowserMocks();
});

afterEach(() => {
  resetFfmpegClient();
  globalThis.Worker = originalWorker;
  globalThis.fetch = originalFetch;
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  if (originalCrossOriginIsolated) {
    Object.defineProperty(globalThis, "crossOriginIsolated", originalCrossOriginIsolated);
  } else {
    delete globalThis.crossOriginIsolated;
  }
});

describe("lib/tool-framework/media/ffmpeg (inline blob module worker)", () => {
  test("fails cleanly when tab is not cross-origin isolated", async () => {
    Object.defineProperty(globalThis, "crossOriginIsolated", {
      configurable: true,
      writable: true,
      value: false,
    });
    await expect(getLoadedFfmpeg()).rejects.toThrow(/cross-origin-isolated/i);
  });

  test("spawns an inline blob module worker and runs a full job with progress and cleanup", async () => {
    MockWorker.handler = defaultWorkerHandler;
    const progressValues = [];
    const statusValues = [];

    const output = await runFfmpegJob({
      inputBytes: new Uint8Array([1, 2, 3, 4]),
      inputExt: "mov",
      outputExt: "gif",
      args: (inputPath, outputPath) => ["-i", inputPath, outputPath],
      onProgress: (ratio) => progressValues.push(ratio),
      onStatus: (status) => statusValues.push(status),
    });

    expect(Array.from(output)).toEqual([71, 73, 70, 56, 57, 97]);
    expect(MockWorker.instances).toHaveLength(1);
    const worker = MockWorker.instances[0];
    expect(worker.url).toMatch(/^blob:mock-/);
    expect(worker.options).toEqual({ type: "module" });

    // Inline worker source must contain native dynamic import(payload.coreURL)
    const workerBlobEntry = createdBlobs.find((entry) => entry.url === worker.url);
    const workerSource = await workerBlobEntry.blob.text();
    expect(workerSource).toContain("await import(payload.coreURL)");
    expect(workerSource).toContain("core.FS.writeFile");
    expect(workerSource).toContain("core.FS.readFile");
    expect(workerSource).toContain("core.reset()");

    expect(worker.messages.map((m) => m.type)).toEqual([
      "LOAD",
      "WRITE_FILE",
      "EXEC",
      "READ_FILE",
      "DELETE_FILE",
      "DELETE_FILE",
    ]);
    const execMsg = worker.messages.find((m) => m.type === "EXEC");
    expect(execMsg.payload.args.slice(0, 4)).toEqual(["-filter_threads", "1", "-filter_complex_threads", "1"]);
    const inputIdx = execMsg.payload.args.indexOf("-i");
    expect(execMsg.payload.args.slice(inputIdx - 2, inputIdx)).toEqual(["-threads", "1"]);
    expect(execMsg.payload.args.slice(-3, -1)).toEqual(["-threads", "1"]);
    expect(progressValues).toEqual([0.5, 1]);
    expect(statusValues.length).toBeGreaterThanOrEqual(2);
  });

  test("withSafeThreadArgs injects decoder, encoder, and filter thread limits and respects explicit caller values", () => {
    const gifArgs = withSafeThreadArgs([
      "-ss",
      "0",
      "-t",
      "5",
      "-i",
      "in.mov",
      "-vf",
      "fps=12,scale=480:-2:flags=lanczos",
      "-loop",
      "0",
      "out.gif",
    ]);
    expect(gifArgs).toEqual([
      "-filter_threads",
      "1",
      "-filter_complex_threads",
      "1",
      "-ss",
      "0",
      "-t",
      "5",
      "-threads",
      "1",
      "-i",
      "in.mov",
      "-vf",
      "fps=12,scale=480:-2:flags=lanczos",
      "-loop",
      "0",
      "-threads",
      "1",
      "out.gif",
    ]);

    // Multi-input command (e.g. subtitle burn-in / soft-mux)
    const multiInput = withSafeThreadArgs([
      "-i",
      "video.mp4",
      "-sub_charenc",
      "UTF-8",
      "-i",
      "captions.srt",
      "-c:v",
      "libx264",
      "out.mp4",
    ]);
    expect(multiInput).toEqual([
      "-filter_threads",
      "1",
      "-filter_complex_threads",
      "1",
      "-threads",
      "1",
      "-i",
      "video.mp4",
      "-sub_charenc",
      "UTF-8",
      "-threads",
      "1",
      "-i",
      "captions.srt",
      "-c:v",
      "libx264",
      "-threads",
      "1",
      "out.mp4",
    ]);

    // Explicit caller thread overrides are respected and helper is idempotent
    const explicit = [
      "-filter_threads",
      "2",
      "-filter_complex_threads",
      "2",
      "-threads",
      "2",
      "-i",
      "in.mp4",
      "-c:v",
      "libx264",
      "-threads",
      "4",
      "out.mp4",
    ];
    expect(withSafeThreadArgs(explicit)).toEqual(explicit);
    expect(withSafeThreadArgs(gifArgs)).toEqual(gifArgs);
  });

  test("reuses singleton worker and serializes concurrent jobs", async () => {
    const order = [];
    MockWorker.handler = (worker, msg) => {
      if (msg.type === "EXEC") {
        order.push(`start:${msg.payload.args[0]}`);
        setTimeout(() => {
          order.push(`end:${msg.payload.args[0]}`);
          worker.emitMessage({ id: msg.id, type: "OK", data: 0 });
        }, 15);
        return;
      }
      defaultWorkerHandler(worker, msg);
    };

    const [a, b] = await Promise.all([
      runFfmpegJob({
        inputBytes: new Uint8Array([1]),
        inputExt: "mp4",
        outputExt: "mp4",
        args: () => ["job1"],
      }),
      runFfmpegJob({
        inputBytes: new Uint8Array([2]),
        inputExt: "mp4",
        outputExt: "mp4",
        args: () => ["job2"],
      }),
    ]);

    expect(a.byteLength).toBe(6);
    expect(b.byteLength).toBe(6);
    expect(MockWorker.instances).toHaveLength(1);
    expect(order).toEqual(["start:job1", "end:job1", "start:job2", "end:job2"]);
  });

  test("terminates worker and revokes blob URLs on mid-job abort, then recovers cleanly", async () => {
    const controller = new AbortController();
    MockWorker.handler = (worker, msg) => {
      if (msg.type === "EXEC") {
        // Trigger abort mid-exec before worker responds
        queueMicrotask(() => controller.abort());
        return;
      }
      defaultWorkerHandler(worker, msg);
    };

    await expect(
      runFfmpegJob({
        inputBytes: new Uint8Array([9, 9]),
        inputExt: "mp4",
        outputExt: "gif",
        args: (i, o) => ["-i", i, o],
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    expect(MockWorker.instances[0].terminated).toBe(true);
    expect(revokedUrls).toHaveLength(4);

    // Next job spawns a fresh worker and succeeds
    MockWorker.handler = defaultWorkerHandler;
    const output = await runFfmpegJob({
      inputBytes: new Uint8Array([9, 9]),
      inputExt: "mp4",
      outputExt: "gif",
      args: (i, o) => ["-i", i, o],
    });
    expect(output.byteLength).toBe(6);
    expect(MockWorker.instances).toHaveLength(2);
  });

  test("recovers cleanly after worker crash (onerror)", async () => {
    MockWorker.handler = (worker, msg) => {
      if (msg.type === "EXEC") {
        queueMicrotask(() => worker.emitError());
        return;
      }
      defaultWorkerHandler(worker, msg);
    };

    await expect(
      runFfmpegJob({
        inputBytes: new Uint8Array([1, 2]),
        inputExt: "mov",
        outputExt: "mp4",
        args: (i, o) => ["-i", i, o],
      }),
    ).rejects.toThrow(/stopped unexpectedly/i);

    expect(MockWorker.instances[0].terminated).toBe(true);

    MockWorker.handler = defaultWorkerHandler;
    const recovered = await runFfmpegJob({
      inputBytes: new Uint8Array([1, 2]),
      inputExt: "mov",
      outputExt: "mp4",
      args: (i, o) => ["-i", i, o],
    });
    expect(recovered.byteLength).toBe(6);
    expect(MockWorker.instances).toHaveLength(2);
  });

  test("sanitizes diagnostic error hints without leaking ffmpeg or wasm terms", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    MockWorker.handler = (worker, msg) => {
      if (msg.type === "EXEC") {
        queueMicrotask(() => {
          worker.emitMessage({
            type: "LOG",
            message: "[libx264 @ 0x1] ffmpeg wasm error: height not divisible by 2 in_abc_123.mov",
          });
          worker.emitMessage({ id: msg.id, type: "OK", data: 1 });
        });
        return;
      }
      defaultWorkerHandler(worker, msg);
    };

    try {
      await expect(
        runFfmpegJob({
          inputBytes: new Uint8Array([1, 2]),
          inputExt: "mov",
          outputExt: "mp4",
          args: (i, o) => ["-i", i, o],
        }),
      ).rejects.toThrow(/Media processing failed/i);

      await runFfmpegJob({
        inputBytes: new Uint8Array([1, 2]),
        inputExt: "mov",
        outputExt: "mp4",
        args: (i, o) => ["-i", i, o],
      }).catch((err) => {
        expect(err.message).not.toMatch(/ffmpeg|wasm|webassembly/i);
        expect(err.message).toContain("not divisible by 2");
      });
    } finally {
      warnSpy.mockRestore();
    }
  });
});

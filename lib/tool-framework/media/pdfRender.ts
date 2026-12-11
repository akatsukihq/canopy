/**
 * PDF rasterisation. This module is the ONLY place in the codebase that may
 * import `pdfjs-dist`, and the only place that sets `GlobalWorkerOptions
 * .workerSrc`. It allocates `OffscreenCanvas`, so it is worker-only and must
 * never be reachable from a main-thread import graph.
 */

import { ToolError, type ToolRunFile, type ToolRunProgress } from "../run.ts";
import type { ToolPageText, ToolPageTextItem } from "../workerProtocol.ts";
import { getRuntimeLimits } from "../limits.ts";
import { clamp, context2d } from "./imageCodec.ts";
import {
  enforcePageLimit,
  isPasswordError,
  resolvePageNumbers,
  validatePdfInput,
  type PdfPageSelection,
} from "./pdfDocument.ts";
import { validatePdfSelection } from "./validation.ts";

/** 100 megapixels — the same ceiling `validation.ts` applies to raster images. */
const MAX_RENDERED_PIXELS = 100_000_000;
/** Larger range chunks reduce PDF.js slice IPC round-trips without buffering whole files. */
const PDF_RANGE_CHUNK_SIZE = 256 * 1024;
/** Bounded concurrency when reading page geometry during PDF inspection. */
const GEOMETRY_BATCH_SIZE = 24;
const PREVIEW_JPEG_QUALITY = 0.86;
const THUMBNAIL_JPEG_QUALITY = 0.72;

function createWorkerAnimationScheduler() {
  if (typeof MessageChannel === "undefined") {
    return {
      requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0),
      cancelAnimationFrame: (handle: number) => clearTimeout(handle),
      dispose() {},
    };
  }
  const channel = new MessageChannel();
  let nextHandle = 1;
  const pending = new Map<number, FrameRequestCallback>();
  channel.port1.onmessage = (event: MessageEvent<number>) => {
    const callback = pending.get(event.data);
    if (!callback) return;
    pending.delete(event.data);
    callback(performance.now());
  };
  return {
    requestAnimationFrame(callback: FrameRequestCallback) {
      const handle = nextHandle++;
      pending.set(handle, callback);
      channel.port2.postMessage(handle);
      return handle;
    },
    cancelAnimationFrame(handle: number) {
      pending.delete(handle);
    },
    dispose() {
      pending.clear();
      channel.port1.onmessage = null;
      channel.port1.close();
      channel.port2.close();
    },
  };
}

export type PdfColorMode = "original" | "grayscale" | "black-and-white";

export type RenderedPdfPage = {
  readonly canvas: OffscreenCanvas;
  readonly pageCount: number;
  readonly pageNumber: number;
  readonly pointHeight: number;
  readonly pointWidth: number;
};

export type RenderPdfRequest = {
  readonly file: ToolRunFile;
  readonly selection: PdfPageSelection;
  readonly dpi: number;
  readonly background: "white" | "transparent";
  readonly signal: AbortSignal;
  readonly color?: PdfColorMode;
  readonly progress?: (progress: ToolRunProgress) => void;
  /** Raster page ceilings are lower than structural ones; off for previews. */
  readonly rasterLimit?: boolean;
};

export type PdfPageThumbnail = {
  readonly pageNumber: number;
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly width: number;
  readonly height: number;
  readonly buffer: ArrayBuffer;
  readonly mime: "image/jpeg" | "image/png";
  readonly renderWidth?: number;
};

export type PdfInspection = {
  readonly pageCount: number;
  readonly pages: readonly {
    readonly pageNumber: number;
    readonly pageWidth: number;
    readonly pageHeight: number;
  }[];
};

export type PdfInspectionSession = PdfInspection & {
  readonly renderThumbnails: (
    pageNumbers: readonly number[],
    renderWidth?: number,
    onThumbnail?: (thumbnail: PdfPageThumbnail) => void,
  ) => Promise<readonly PdfPageThumbnail[]>;
  readonly extractText: (pageNumbers?: readonly number[]) => Promise<readonly ToolPageText[]>;
  readonly close: () => Promise<void>;
};

type WorkerCanvas = {
  canvas: OffscreenCanvas | null;
  context: OffscreenCanvasRenderingContext2D | null;
};

// PDF.js also needs scratch canvases for image scaling and transparency.
// Its default DOMCanvasFactory cannot create those inside a worker.
class WorkerCanvasFactory {
  create(width: number, height: number) {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: context2d(canvas) };
  }

  reset({ canvas }: WorkerCanvas, width: number, height: number) {
    if (!canvas) throw new Error("Canvas is not available.");
    canvas.width = width;
    canvas.height = height;
  }

  destroy(target: WorkerCanvas) {
    if (target.canvas) target.canvas.width = target.canvas.height = 0;
    target.canvas = null;
    target.context = null;
  }
}

async function openPdfDocument(file: ToolRunFile, signal: AbortSignal) {
  signal.throwIfAborted();
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    import.meta.url,
  ).toString();
  const range = new pdfjs.PDFDataRangeTransport(file.size, null);
  let aborted = false;
  let loadingTask: ReturnType<typeof pdfjs.getDocument> | null = null;
  let rejectRangeRead: (reason: unknown) => void = () => undefined;
  const rangeReadFailure = new Promise<never>((_resolve, reject) => {
    rejectRangeRead = reject;
  });
  // The race below observes this rejection while the document is opening. The
  // extra observer also prevents a late Blob read failure from becoming an
  // unhandled rejection after PDF.js has already rejected for another reason.
  void rangeReadFailure.catch(() => undefined);

  const failRangeRead = (_cause: unknown) => {
    if (aborted || signal.aborted) return;
    aborted = true;
    const error = new ToolError(
      "file-read-failed",
      "The PDF could not be read from this device.",
      "Choose the file again and keep it available until processing finishes.",
      {
        messageRef: { key: "media.pdf.fileReadFailed" },
        recoveryMessage: { key: "media.recovery.pdf.fileReadFailed" },
      },
    );
    rejectRangeRead(error);
    range.abort();
    void loadingTask?.destroy();
  };
  range.requestDataRange = (begin, end) => {
    if (aborted || signal.aborted) return;
    let read: Promise<ArrayBuffer>;
    try {
      read = file.source.slice(begin, end).arrayBuffer();
    } catch (error) {
      failRangeRead(error);
      return;
    }
    void read.then((buffer) => {
      if (!aborted && !signal.aborted) {
        range.onDataRange(begin, new Uint8Array(buffer));
      }
    }, failRangeRead);
  };
  range.abort = () => {
    aborted = true;
  };
  const workerFonts = (globalThis as unknown as { fonts?: FontFaceSet }).fonts;
  const documentOptions = {
    CanvasFactory: WorkerCanvasFactory,
    disableAutoFetch: true,
    disableStream: true,
    isEvalSupported: false,
    length: file.size,
    maxImageSize: MAX_RENDERED_PIXELS,
    // OffscreenCanvas uses the worker's font set, not document.fonts.
    ownerDocument: workerFonts ? { fonts: workerFonts } : undefined,
    range,
    rangeChunkSize: PDF_RANGE_CHUNK_SIZE,
    stopAtErrors: true,
    useWorkerFetch: false,
  } as unknown as Parameters<typeof pdfjs.getDocument>[0];
  loadingTask = pdfjs.getDocument(documentOptions);
  const abort = () => {
    range.abort();
    void loadingTask.destroy();
  };
  let closed = false;
  signal.addEventListener("abort", abort, { once: true });
  try {
    return {
      document: await Promise.race([loadingTask.promise, rangeReadFailure]),
      Util: pdfjs.Util,
      read<T>(operation: Promise<T>) {
        return Promise.race([operation, rangeReadFailure]);
      },
      async close() {
        if (closed) return;
        closed = true;
        signal.removeEventListener("abort", abort);
        range.abort();
        await loadingTask.destroy().catch(() => undefined);
      },
    };
  } catch (error) {
    signal.removeEventListener("abort", abort);
    range.abort();
    await loadingTask.destroy().catch(() => undefined);
    throw error;
  }
}

export async function forEachRenderedPdfPage(
  request: RenderPdfRequest,
  onPage: (page: RenderedPdfPage, index: number, total: number) => Promise<void>,
): Promise<{ pageCount: number }> {
  const { file, selection, dpi, background, signal, color = "original", progress, rasterLimit = true } = request;
  const renderScheduler = createWorkerAnimationScheduler();
  let opened: Awaited<ReturnType<typeof openPdfDocument>> | null = null;
  try {
    opened = await openPdfDocument(file, signal);
    const { document } = opened;
    const pages = resolvePageNumbers(selection, document.numPages);
    enforcePageLimit(file, pages.length, rasterLimit);
    for (let index = 0; index < pages.length; index += 1) {
      signal.throwIfAborted();
      const pageNumber = pages[index];
      const page = await opened.read(document.getPage(pageNumber));
      const pointViewport = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: dpi / 72 });
      const width = Math.max(1, Math.ceil(viewport.width));
      const height = Math.max(1, Math.ceil(viewport.height));
      if (width * height > MAX_RENDERED_PIXELS) {
        throw new ToolError("too-many-pixels", "A rendered PDF page exceeds 100 megapixels.", undefined, {
          messageRef: { key: "media.pdf.tooManyPixels" },
        });
      }
      const canvas = new OffscreenCanvas(width, height);
      const context = context2d(canvas);
      if (background === "white") {
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
      }
      progress?.({
        completed: index,
        total: pages.length,
        stage: "Rendering PDF page",
        stageMessage: { key: "media.progress.renderingPdfPage" },
      });
      Object.assign(globalThis, { window: renderScheduler });
      try {
        await opened.read(
          page.render({
            background: background === "white" ? "#ffffff" : "rgba(0,0,0,0)",
            canvas: null,
            canvasContext: context as unknown as CanvasRenderingContext2D,
            viewport,
          }).promise,
        );
      } finally {
        Reflect.deleteProperty(globalThis, "window");
      }
      if (color !== "original") applyColorMode(context, width, height, color);
      try {
        await onPage(
          {
            canvas,
            pageCount: document.numPages,
            pageNumber,
            pointHeight: pointViewport.height,
            pointWidth: pointViewport.width,
          },
          index,
          pages.length,
        );
      } finally {
        canvas.width = 1;
        canvas.height = 1;
        page.cleanup();
      }
    }
    return { pageCount: document.numPages };
  } catch (error) {
    if (isPasswordError(error)) {
      throw new ToolError("encrypted-pdf", "Encrypted or password-protected PDFs are not supported.", undefined, {
        messageRef: { key: "media.pdf.encryptedPdf" },
      });
    }
    throw error;
  } finally {
    renderScheduler.dispose();
    if (opened) {
      try {
        await opened.close();
      } catch {
        // The document may already be torn down after a parse failure.
      }
    }
  }
}

/**
 * Opens one range-backed inspection document and returns geometry for every
 * page. Raster work is deliberately deferred until `renderThumbnails` asks for
 * pages that are visible or close to the viewport.
 */
export async function openPdfInspectionSession(
  file: ToolRunFile,
  thumbnailWidth: number,
  signal: AbortSignal,
): Promise<PdfInspectionSession> {
  await validatePdfInput(file);
  const selection = validatePdfSelection([{ size: file.size }]);
  if (!selection.ok) throw new ToolError(selection.code, selection.message, undefined, selection.details);
  let opened: Awaited<ReturnType<typeof openPdfDocument>>;
  try {
    opened = await openPdfDocument(file, signal);
  } catch (error) {
    if (isPasswordError(error)) {
      throw new ToolError("encrypted-pdf", "Encrypted or password-protected PDFs are not supported.", undefined, {
        messageRef: { key: "media.pdf.encryptedPdf" },
      });
    }
    throw error;
  }
  const pages: PdfInspection["pages"][number][] = [];
  const scheduler = createWorkerAnimationScheduler();
  let closed = false;
  let queue: Promise<void> = Promise.resolve();

  const renderRequested = async (
    pageNumbers: readonly number[],
    renderWidth?: number,
    onThumbnail?: (thumbnail: PdfPageThumbnail) => void,
  ): Promise<readonly PdfPageThumbnail[]> => {
    if (closed) throw new DOMException("The inspection is closed.", "AbortError");
    signal.throwIfAborted();
    if (
      renderWidth !== undefined &&
      (!Number.isInteger(renderWidth) || renderWidth < 1 || renderWidth > getRuntimeLimits().pdfPreviewMaxWidth)
    ) {
      throw new ToolError("invalid-preview-size", "The requested PDF preview size is invalid.", undefined, {
        messageRef: { key: "media.pdf.invalidPreviewSize" },
      });
    }
    const unique = [...new Set(pageNumbers)];
    if (
      unique.some(
        (pageNumber) => !Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > opened.document.numPages,
      )
    ) {
      throw new ToolError("invalid-page-selection", "A requested PDF preview page does not exist.", undefined, {
        messageRef: { key: "media.pdf.invalidPageSelection" },
      });
    }
    const thumbnails: PdfPageThumbnail[] = [];
    const quality = renderWidth === undefined ? THUMBNAIL_JPEG_QUALITY : PREVIEW_JPEG_QUALITY;
    let scratchCanvas: OffscreenCanvas | null = null;
    try {
      for (const pageNumber of unique) {
        signal.throwIfAborted();
        if (closed) throw new DOMException("The inspection is closed.", "AbortError");
        const page = await opened.read(opened.document.getPage(pageNumber));
        try {
          const point = page.getViewport({ scale: 1 });
          const scale = Math.min(
            renderWidth === undefined ? Math.min(1, thumbnailWidth / point.width) : renderWidth / point.width,
            Math.sqrt(getRuntimeLimits().pdfPreviewMaxPixels / (point.width * point.height)),
          );
          const viewport = page.getViewport({ scale });
          const width = Math.max(1, Math.floor(viewport.width));
          const height = Math.max(1, Math.floor(viewport.height));
          if (!scratchCanvas) {
            scratchCanvas = new OffscreenCanvas(width, height);
          } else {
            scratchCanvas.width = width;
            scratchCanvas.height = height;
          }
          const context = context2d(scratchCanvas);
          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, width, height);
          Object.assign(globalThis, { window: scheduler });
          try {
            await opened.read(
              page.render({
                background: "#ffffff",
                canvas: null,
                canvasContext: context as unknown as CanvasRenderingContext2D,
                viewport,
              }).promise,
            );
          } finally {
            Reflect.deleteProperty(globalThis, "window");
          }
          const thumbnail: PdfPageThumbnail = {
            pageNumber,
            pageWidth: point.width,
            pageHeight: point.height,
            width,
            height,
            buffer: await encodeCanvas(scratchCanvas, "jpg", quality),
            mime: "image/jpeg",
            ...(renderWidth === undefined ? {} : { renderWidth }),
          };
          if (onThumbnail) {
            onThumbnail(thumbnail);
          } else {
            thumbnails.push(thumbnail);
          }
        } finally {
          page.cleanup();
        }
      }
    } finally {
      if (scratchCanvas) {
        scratchCanvas.width = 1;
        scratchCanvas.height = 1;
      }
    }
    return thumbnails;
  };

  const extractRequestedText = async (pageNumbers?: readonly number[]): Promise<readonly ToolPageText[]> => {
    if (closed) throw new DOMException("The inspection is closed.", "AbortError");
    signal.throwIfAborted();
    const targetPages =
      pageNumbers === undefined
        ? Array.from({ length: opened.document.numPages }, (_, index) => index + 1)
        : [...new Set(pageNumbers)];
    if (
      targetPages.some(
        (pageNumber) => !Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > opened.document.numPages,
      )
    ) {
      throw new ToolError("invalid-page-selection", "A requested PDF preview page does not exist.", undefined, {
        messageRef: { key: "media.pdf.invalidPageSelection" },
      });
    }
    const extracted: ToolPageText[] = [];
    for (const pageNumber of targetPages) {
      signal.throwIfAborted();
      if (closed) throw new DOMException("The inspection is closed.", "AbortError");
      const page = await opened.read(opened.document.getPage(pageNumber));
      try {
        const viewport = page.getViewport({ scale: 1 });
        const textContent = await opened.read(page.getTextContent());
        const items: ToolPageTextItem[] = [];
        if (viewport.width > 0 && viewport.height > 0) {
          for (const rawItem of textContent.items) {
            if (!("str" in rawItem) || typeof rawItem.str !== "string" || rawItem.str.length === 0) continue;
            const tx = opened.Util.transform(viewport.transform, rawItem.transform) as readonly number[];
            const fontHeight = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 10;
            const itemWidth =
              typeof rawItem.width === "number" && Number.isFinite(rawItem.width) ? Math.max(0, rawItem.width) : 0;
            const w = itemWidth > 0 ? itemWidth : fontHeight * 0.5 * rawItem.str.length;
            const angle = Math.atan2(tx[1], tx[0]);
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);
            const ox = tx[4];
            const oy = tx[5];
            const top = -fontHeight * 0.85;
            const bottom = fontHeight * 0.2;
            const corners: readonly (readonly [number, number])[] = [
              [0, top],
              [w, top],
              [w, bottom],
              [0, bottom],
            ];
            let minX = Number.POSITIVE_INFINITY;
            let minY = Number.POSITIVE_INFINITY;
            let maxX = Number.NEGATIVE_INFINITY;
            let maxY = Number.NEGATIVE_INFINITY;
            for (const [lx, ly] of corners) {
              const rx = ox + lx * cos - ly * sin;
              const ry = oy + lx * sin + ly * cos;
              if (rx < minX) minX = rx;
              if (ry < minY) minY = ry;
              if (rx > maxX) maxX = rx;
              if (ry > maxY) maxY = ry;
            }
            const x1 = clamp(minX / viewport.width, 0, 1);
            const y1 = clamp(minY / viewport.height, 0, 1);
            const x2 = clamp(maxX / viewport.width, 0, 1);
            const y2 = clamp(maxY / viewport.height, 0, 1);
            items.push({
              str: rawItem.str,
              x: x1,
              y: y1,
              width: Math.max(0, x2 - x1),
              height: Math.max(0, y2 - y1),
              hasEOL: Boolean(rawItem.hasEOL),
            });
          }
        }
        extracted.push({ pageNumber, items });
      } finally {
        page.cleanup();
      }
    }
    return extracted;
  };

  try {
    enforcePageLimit(file, opened.document.numPages, false);
    for (let start = 1; start <= opened.document.numPages; start += GEOMETRY_BATCH_SIZE) {
      signal.throwIfAborted();
      const end = Math.min(opened.document.numPages, start + GEOMETRY_BATCH_SIZE - 1);
      const batchNumbers = Array.from({ length: end - start + 1 }, (_, index) => start + index);
      const batch = await Promise.all(
        batchNumbers.map(async (pageNumber) => {
          const page = await opened.read(opened.document.getPage(pageNumber));
          try {
            const point = page.getViewport({ scale: 1 });
            return {
              pageNumber,
              pageWidth: point.width,
              pageHeight: point.height,
            };
          } finally {
            page.cleanup();
          }
        }),
      );
      pages.push(...batch);
    }
    return {
      pageCount: opened.document.numPages,
      pages,
      renderThumbnails(pageNumbers, renderWidth, onThumbnail) {
        const result = queue.then(() => renderRequested(pageNumbers, renderWidth, onThumbnail));
        queue = result.then(
          () => undefined,
          () => undefined,
        );
        return result;
      },
      extractText(pageNumbers) {
        const result = queue.then(() => extractRequestedText(pageNumbers));
        queue = result.then(
          () => undefined,
          () => undefined,
        );
        return result;
      },
      async close() {
        if (closed) return;
        closed = true;
        await queue.catch(() => undefined);
        scheduler.dispose();
        await opened.close();
      },
    };
  } catch (error) {
    scheduler.dispose();
    await opened.close().catch(() => undefined);
    if (isPasswordError(error)) {
      throw new ToolError("encrypted-pdf", "Encrypted or password-protected PDFs are not supported.", undefined, {
        messageRef: { key: "media.pdf.encryptedPdf" },
      });
    }
    throw error;
  }
}

export async function encodeCanvas(
  canvas: OffscreenCanvas,
  extension: "jpg" | "png",
  quality: number,
): Promise<ArrayBuffer> {
  const clampedQuality = clamp(quality, 0.01, 1);
  if (typeof canvas.convertToBlob === "function") {
    try {
      const blob = await canvas.convertToBlob({
        type: extension === "jpg" ? "image/jpeg" : "image/png",
        ...(extension === "jpg" ? { quality: clampedQuality } : {}),
      });
      if (blob.size > 0) return await blob.arrayBuffer();
    } catch {
      // Fall back to WASM codecs if native OffscreenCanvas encoding is unavailable.
    }
  }
  const image = context2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
  if (extension === "jpg") {
    const { encode } = await import("@jsquash/jpeg");
    return encode(image, { quality: Math.round(clampedQuality * 100) });
  }
  const { encode } = await import("@jsquash/png");
  return encode(image);
}

export function applyColorMode(
  context: OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  mode: "grayscale" | "black-and-white",
): void {
  const image = context.getImageData(0, 0, width, height);
  for (let index = 0; index < image.data.length; index += 4) {
    const luminance = Math.round(
      image.data[index] * 0.2126 + image.data[index + 1] * 0.7152 + image.data[index + 2] * 0.0722,
    );
    const value = mode === "black-and-white" ? (luminance >= 128 ? 255 : 0) : luminance;
    image.data[index] = value;
    image.data[index + 1] = value;
    image.data[index + 2] = value;
  }
  context.putImageData(image, 0, 0);
}

import { isPasswordError } from "@/lib/tool-framework/media/pdfDocument";
import { createOutputFilename, detectMediaKind, sanitizeBaseName } from "@/lib/tool-framework/media/validation";
import { getMediaVendorOrigin, mediaVendorUrl } from "@/lib/tool-framework/media/vendorOrigin";
import type { ToolResult, ToolValidationIssue } from "@/lib/tool-framework/result";
import { ToolError, type ToolRun, type ToolRunFile } from "@/lib/tool-framework/run";

const SUPPORTED_LANGUAGES = new Set(["eng", "hin", "spa", "fra", "deu", "por", "ara", "chi_sim", "jpn", "rus"]);

const DEFAULT_MAX_PAGES = 10;
const MIN_MAX_PAGES = 1;
const MAX_MAX_PAGES = 50;
const OCR_PDF_SCALE = 2;
const MAX_CANVAS_PIXELS = 40_000_000;
const PDF_RANGE_CHUNK_SIZE = 256 * 1024;

type OutputFormat = "text" | "markdown";

type Settings = {
  readonly language: string;
  readonly outputFormat: OutputFormat;
  readonly maxPages: number;
};

type RenderTarget =
  | {
      readonly kind: "dom";
      readonly canvas: HTMLCanvasElement;
      readonly context: CanvasRenderingContext2D;
    }
  | {
      readonly kind: "offscreen";
      readonly canvas: OffscreenCanvas;
      readonly context: OffscreenCanvasRenderingContext2D;
    };

function normalizeLanguage(value: string): string {
  const trimmed = value.trim();
  return SUPPORTED_LANGUAGES.has(trimmed) ? trimmed : "eng";
}

function clampMaxPages(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MAX_PAGES;
  return Math.max(MIN_MAX_PAGES, Math.min(MAX_MAX_PAGES, Math.round(value)));
}

function cleanOcrText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/u).length;
}

function createRenderTarget(width: number, height: number): RenderTarget {
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) {
      throw new ToolError("canvas-unavailable", "Could not prepare a drawing surface for OCR.", undefined, {
        messageRef: { key: "errors.canvasUnavailable" },
      });
    }
    return { kind: "dom", canvas, context };
  }
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) {
      throw new ToolError("canvas-unavailable", "Could not prepare a drawing surface for OCR.", undefined, {
        messageRef: { key: "errors.canvasUnavailable" },
      });
    }
    return { kind: "offscreen", canvas, context };
  }
  throw new ToolError("canvas-unavailable", "Could not prepare a drawing surface for OCR.", undefined, {
    messageRef: { key: "errors.canvasUnavailable" },
  });
}

async function targetToPngBlob(target: RenderTarget): Promise<Blob> {
  if (target.kind === "offscreen") {
    return target.canvas.convertToBlob({ type: "image/png" });
  }
  return new Promise<Blob>((resolve, reject) => {
    target.canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode rendered PDF page for OCR."));
    }, "image/png");
  });
}

function releaseRenderTarget(target: RenderTarget): void {
  target.canvas.width = 0;
  target.canvas.height = 0;
}

async function openMainThreadPdf(file: ToolRunFile, signal: AbortSignal) {
  signal.throwIfAborted();
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    import.meta.url,
  ).toString();

  const range = new pdfjs.PDFDataRangeTransport(file.size, null);
  let aborted = false;
  let loadingTask: ReturnType<typeof pdfjs.getDocument> | null = null;
  let rejectRangeRead: (reason: unknown) => void = () => undefined;
  const rangeReadFailure = new Promise<never>((_resolve, reject) => {
    rejectRangeRead = reject;
  });
  void rangeReadFailure.catch(() => undefined);

  const failRangeRead = () => {
    if (aborted || signal.aborted) return;
    aborted = true;
    const error = new ToolError(
      "file-read-failed",
      "The PDF could not be read from this device.",
      "Choose the file again and keep it available until recognition finishes.",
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
    } catch {
      failRangeRead();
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

  const options = {
    disableAutoFetch: true,
    disableStream: true,
    isEvalSupported: false,
    length: file.size,
    range,
    rangeChunkSize: PDF_RANGE_CHUNK_SIZE,
    stopAtErrors: true,
    useWorkerFetch: false,
  } as unknown as Parameters<typeof pdfjs.getDocument>[0];

  loadingTask = pdfjs.getDocument(options);
  const onAbort = () => {
    range.abort();
    void loadingTask?.destroy();
  };
  let closed = false;
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    const document = await Promise.race([loadingTask.promise, rangeReadFailure]);
    return {
      document,
      read<T>(operation: Promise<T>): Promise<T> {
        return Promise.race([operation, rangeReadFailure]);
      },
      async close() {
        if (closed) return;
        closed = true;
        signal.removeEventListener("abort", onAbort);
        range.abort();
        await loadingTask.destroy().catch(() => undefined);
      },
    };
  } catch (error) {
    signal.removeEventListener("abort", onAbort);
    range.abort();
    await loadingTask.destroy().catch(() => undefined);
    if (isPasswordError(error)) {
      throw new ToolError("encrypted-pdf", "Encrypted or password-protected PDFs are not supported.", undefined, {
        messageRef: { key: "media.pdf.encryptedPdf" },
      });
    }
    if (error instanceof ToolError) throw error;
    throw new ToolError("malformed-pdf", "The PDF is malformed or unsupported.", undefined, {
      messageRef: { key: "media.pdf.malformedPdf" },
    });
  }
}

function formatImageOutput(fileName: string, text: string, outputFormat: OutputFormat): string {
  if (outputFormat !== "markdown") return text;
  const stem = sanitizeBaseName(fileName.replace(/\.[^.]+$/, ""), "Document");
  return text ? `# ${stem}\n\n${text}` : `# ${stem}`;
}

function formatPdfPagesOutput(
  fileName: string,
  pages: readonly { readonly pageNumber: number; readonly text: string }[],
  outputFormat: OutputFormat,
): string {
  if (outputFormat === "markdown") {
    const stem = sanitizeBaseName(fileName.replace(/\.[^.]+$/, ""), "Document");
    const sections = pages.map(({ pageNumber, text }) =>
      text ? `## Page ${pageNumber}\n\n${text}` : `## Page ${pageNumber}\n\n*(No text detected on this page)*`,
    );
    return `# ${stem}\n\n${sections.join("\n\n---\n\n")}`;
  }
  if (pages.length === 1) {
    return pages[0].text;
  }
  return pages
    .map(({ pageNumber, text }) => (text ? `--- Page ${pageNumber} ---\n\n${text}` : `--- Page ${pageNumber} ---`))
    .join("\n\n");
}

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const file = ctx.input.files[0];
  if (!file) {
    throw new ToolError("no-files", "Choose a PDF or image to recognize text from.", undefined, {
      messageRef: { key: "errors.noFiles" },
    });
  }

  ctx.signal.throwIfAborted();
  const lang = normalizeLanguage(ctx.settings.language);
  const outputFormat: OutputFormat = ctx.settings.outputFormat === "markdown" ? "markdown" : "text";
  const maxPages = clampMaxPages(ctx.settings.maxPages);

  const prefix = new Uint8Array(await file.source.slice(0, 64).arrayBuffer());
  const detectedKind = detectMediaKind(prefix);
  const isPdf = detectedKind === "pdf" || (!detectedKind && file.mime === "application/pdf");

  const langPath =
    lang === "eng"
      ? mediaVendorUrl("tesseract/lang")
      : getMediaVendorOrigin()
        ? mediaVendorUrl("tesseract/lang")
        : "https://cdn.jsdelivr.net/npm/@tesseract.js-data/" + lang + "@1.0.0/4.0.0";

  const { createWorker } = await import("tesseract.js");
  ctx.signal.throwIfAborted();

  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  const terminateWorker = () => {
    const active = worker;
    worker = null;
    if (active) void active.terminate().catch(() => undefined);
  };
  ctx.signal.addEventListener("abort", terminateWorker, { once: true });

  try {
    try {
      worker = await createWorker(lang, 1, {
        workerPath: mediaVendorUrl("tesseract/worker.min.js"),
        corePath: mediaVendorUrl("tesseract/core"),
        langPath,
      });
    } catch (error) {
      if (ctx.signal.aborted) throw new DOMException("Aborted", "AbortError");
      throw new ToolError(
        "ocr-init-failed",
        "Could not load the selected language data for text recognition.",
        "Check your connection if you selected a non-English language, or switch back to English and try again.",
        {
          messageRef: { key: "errors.ocrInitFailed" },
          recoveryMessage: { key: "recovery.ocrInitFailed" },
        },
      );
    }

    ctx.signal.throwIfAborted();
    const issues: ToolValidationIssue[] = [];

    if (!isPdf) {
      ctx.progress({
        completed: 0,
        total: 1,
        stage: "Recognizing text",
        stageMessage: { key: "progress.recognizingImage" },
      });
      const recognition = await worker.recognize(file.source);
      ctx.signal.throwIfAborted();
      const cleaned = cleanOcrText(recognition.data.text ?? "");
      const confidence = Math.max(0, Math.min(100, Math.round(recognition.data.confidence ?? 0)));
      const formatted = formatImageOutput(file.name, cleaned, outputFormat);
      const words = countWords(cleaned);

      if (!cleaned) {
        issues.push({
          target: "input",
          message: "No readable text was detected in this image. Try a clearer image or a different language.",
          messageRef: { key: "issues.noTextDetected" },
        });
      }

      ctx.progress({
        completed: 1,
        total: 1,
        stage: "Recognition complete",
        stageMessage: { key: "progress.complete" },
      });

      return {
        render: "text",
        text: formatted,
        language: outputFormat === "markdown" ? "markdown" : undefined,
        downloadName: createOutputFilename(file.name, outputFormat === "markdown" ? "md" : "txt", "ocr"),
        stats: [
          { label: "Pages processed", labelMessage: { key: "stats.pagesProcessed" }, value: "1" },
          { label: "Words", labelMessage: { key: "stats.words" }, value: words.toLocaleString() },
          { label: "Characters", labelMessage: { key: "stats.characters" }, value: cleaned.length.toLocaleString() },
          { label: "Confidence", labelMessage: { key: "stats.confidence" }, value: `${confidence}%` },
        ],
        ...(issues.length > 0 ? { issues } : {}),
      };
    }

    const opened = await openMainThreadPdf(file, ctx.signal);
    try {
      const totalPages = opened.document.numPages;
      const pagesToProcess = Math.min(totalPages, maxPages);
      const pageResults: { pageNumber: number; text: string; confidence: number }[] = [];

      for (let pageNumber = 1; pageNumber <= pagesToProcess; pageNumber += 1) {
        ctx.signal.throwIfAborted();
        ctx.progress({
          completed: pageNumber - 1,
          total: pagesToProcess,
          stage: `Recognizing page ${pageNumber} of ${pagesToProcess}`,
          stageMessage: { key: "progress.recognizingPage", values: { page: pageNumber, total: pagesToProcess } },
        });

        const page = await opened.read(opened.document.getPage(pageNumber));
        let target: RenderTarget | null = null;
        try {
          const baseViewport = page.getViewport({ scale: 1 });
          const pixelCapScale = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, baseViewport.width * baseViewport.height));
          const scale = Math.min(OCR_PDF_SCALE, pixelCapScale);
          const viewport = page.getViewport({ scale });
          const width = Math.max(1, Math.ceil(viewport.width));
          const height = Math.max(1, Math.ceil(viewport.height));

          target = createRenderTarget(width, height);
          target.context.fillStyle = "#ffffff";
          target.context.fillRect(0, 0, width, height);

          await opened.read(
            page.render({
              background: "#ffffff",
              canvas: null,
              canvasContext: target.context as unknown as CanvasRenderingContext2D,
              viewport,
            }).promise,
          );
          ctx.signal.throwIfAborted();

          const blob = await targetToPngBlob(target);
          releaseRenderTarget(target);
          target = null;

          const recognition = await worker.recognize(blob);
          ctx.signal.throwIfAborted();
          pageResults.push({
            pageNumber,
            text: cleanOcrText(recognition.data.text ?? ""),
            confidence: Math.max(0, Math.min(100, Math.round(recognition.data.confidence ?? 0))),
          });
        } finally {
          if (target) releaseRenderTarget(target);
          page.cleanup();
        }
      }

      if (totalPages > pagesToProcess) {
        issues.push({
          target: "settings",
          targetId: "maxPages",
          message: `Processed the first ${pagesToProcess} of ${totalPages} pages. Increase Max PDF pages to recognize more.`,
          messageRef: { key: "issues.pageLimitReached", values: { processed: pagesToProcess, total: totalPages } },
        });
      }

      const rawJoined = pageResults
        .map((entry) => entry.text)
        .filter(Boolean)
        .join("\n\n");
      if (!rawJoined) {
        issues.push({
          target: "input",
          message:
            "No readable text was detected in the processed pages. Check the selected language and scan quality.",
          messageRef: { key: "issues.noPdfTextDetected" },
        });
      }

      const avgConfidence =
        pageResults.length > 0
          ? Math.round(pageResults.reduce((sum, entry) => sum + entry.confidence, 0) / pageResults.length)
          : 0;
      const formatted = formatPdfPagesOutput(file.name, pageResults, outputFormat);
      const words = countWords(rawJoined);

      ctx.progress({
        completed: pagesToProcess,
        total: pagesToProcess,
        stage: "Recognition complete",
        stageMessage: { key: "progress.complete" },
      });

      return {
        render: "text",
        text: formatted,
        language: outputFormat === "markdown" ? "markdown" : undefined,
        downloadName: createOutputFilename(file.name, outputFormat === "markdown" ? "md" : "txt", "ocr"),
        stats: [
          {
            label: "Pages processed",
            labelMessage: { key: "stats.pagesProcessed" },
            value: totalPages > pagesToProcess ? `${pagesToProcess} / ${totalPages}` : `${pagesToProcess}`,
          },
          { label: "Words", labelMessage: { key: "stats.words" }, value: words.toLocaleString() },
          { label: "Characters", labelMessage: { key: "stats.characters" }, value: rawJoined.length.toLocaleString() },
          { label: "Confidence", labelMessage: { key: "stats.confidence" }, value: `${avgConfidence}%` },
        ],
        ...(issues.length > 0 ? { issues } : {}),
      };
    } finally {
      await opened.close();
    }
  } finally {
    ctx.signal.removeEventListener("abort", terminateWorker);
    terminateWorker();
  }
};

export default run;

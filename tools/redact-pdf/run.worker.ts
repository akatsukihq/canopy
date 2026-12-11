/**
 * Permanent burn-in PDF redaction worker.
 *
 * Redacted pages (or all pages when `flattenScope === "all"`) are rasterized
 * onto an `OffscreenCanvas`, redacted regions are destructively overwritten
 * directly in the pixel buffer (either solid fill with optional contrasting
 * label or coarse mosaic averaging), and the flattened bitmap is re-encoded
 * into a clean `PDFDocument` so no selectable text, annotations, or vector
 * streams remain underneath redacted regions.
 */

import { context2d } from "../../lib/tool-framework/media/imageCodec.ts";
import { enforcePageLimit, loadPdf, validatePdfInput } from "../../lib/tool-framework/media/pdfDocument.ts";
import { encodeCanvas, forEachRenderedPdfPage } from "../../lib/tool-framework/media/pdfRender.ts";
import { createOutputFilename, validatePdfSelection } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import {
  normalizeDpi,
  normalizeFillColor,
  normalizeFlattenScope,
  normalizeStyle,
  parseRedactions,
  type RedactionBox,
  type RedactionStyle,
  type RedactSettings,
} from "./plan.ts";

const JPEG_QUALITY = 0.85;
const MAX_OVERLAY_LABEL_LENGTH = 48;
const MIN_PIXELATE_BLOCK = 8;
const MAX_PIXELATE_BLOCK = 40;
const MIN_LABEL_WIDTH = 24;
const MIN_LABEL_HEIGHT = 12;
const MIN_LABEL_FONT_SIZE = 8;
const MAX_LABEL_FONT_SIZE = 42;
const OVERLAY_FONT_FAMILY = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

export type RedactionBurnContext = Pick<
  OffscreenCanvasRenderingContext2D,
  | "fillStyle"
  | "font"
  | "textAlign"
  | "textBaseline"
  | "save"
  | "restore"
  | "fillRect"
  | "getImageData"
  | "putImageData"
  | "measureText"
  | "fillText"
>;

export type BurnRedactionOptions = {
  readonly style: RedactionStyle;
  readonly fillColor: string;
  readonly overlayLabel?: string;
};

function contrastingTextColor(hexColor: string): string {
  const r = Number.parseInt(hexColor.slice(1, 3), 16);
  const g = Number.parseInt(hexColor.slice(3, 5), 16);
  const b = Number.parseInt(hexColor.slice(5, 7), 16);
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return luminance >= 128 ? "#111214" : "#ffffff";
}

function pixelateRegion(context: RedactionBurnContext, px: number, py: number, pw: number, ph: number): void {
  const imageData = context.getImageData(px, py, pw, ph);
  const { data } = imageData;
  const block = Math.min(MAX_PIXELATE_BLOCK, Math.max(MIN_PIXELATE_BLOCK, Math.round(Math.min(pw, ph) / 3)));

  for (let tileY = 0; tileY < ph; tileY += block) {
    const tileEndY = Math.min(ph, tileY + block);
    for (let tileX = 0; tileX < pw; tileX += block) {
      const tileEndX = Math.min(pw, tileX + block);
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let count = 0;

      for (let y = tileY; y < tileEndY; y += 1) {
        const rowOffset = y * pw * 4;
        for (let x = tileX; x < tileEndX; x += 1) {
          const offset = rowOffset + x * 4;
          rSum += data[offset];
          gSum += data[offset + 1];
          bSum += data[offset + 2];
          count += 1;
        }
      }

      const rAvg = Math.round(rSum / count);
      const gAvg = Math.round(gSum / count);
      const bAvg = Math.round(bSum / count);

      for (let y = tileY; y < tileEndY; y += 1) {
        const rowOffset = y * pw * 4;
        for (let x = tileX; x < tileEndX; x += 1) {
          const offset = rowOffset + x * 4;
          data[offset] = rAvg;
          data[offset + 1] = gAvg;
          data[offset + 2] = bAvg;
          data[offset + 3] = 255;
        }
      }
    }
  }

  context.putImageData(imageData, px, py);
}

function fillSolidRegion(
  context: RedactionBurnContext,
  px: number,
  py: number,
  pw: number,
  ph: number,
  fillColor: string,
  overlayLabel: string,
): void {
  context.save();
  try {
    context.fillStyle = fillColor;
    context.fillRect(px, py, pw, ph);
    if (overlayLabel && pw >= MIN_LABEL_WIDTH && ph >= MIN_LABEL_HEIGHT) {
      let fontSize = Math.max(MIN_LABEL_FONT_SIZE, Math.min(MAX_LABEL_FONT_SIZE, Math.floor(ph * 0.58)));
      context.font = `700 ${fontSize}px ${OVERLAY_FONT_FAMILY}`;
      const availableWidth = pw - 8;
      const measured = context.measureText(overlayLabel).width;
      if (measured > availableWidth && measured > 0) {
        fontSize = Math.max(MIN_LABEL_FONT_SIZE, Math.floor((fontSize * availableWidth) / measured));
        context.font = `700 ${fontSize}px ${OVERLAY_FONT_FAMILY}`;
      }
      context.fillStyle = contrastingTextColor(fillColor);
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(overlayLabel, px + pw / 2, py + ph / 2, Math.max(1, pw - 6));
    }
  } finally {
    context.restore();
  }
}

export function burnRedactionsOntoCanvas(
  context: RedactionBurnContext,
  width: number,
  height: number,
  boxes: readonly RedactionBox[],
  options: BurnRedactionOptions,
): void {
  if (width <= 0 || height <= 0 || boxes.length === 0) return;

  const fillColor = normalizeFillColor(options.fillColor);
  const overlayLabel = (options.overlayLabel ?? "").trim().slice(0, MAX_OVERLAY_LABEL_LENGTH);

  for (const box of boxes) {
    const px = Math.max(0, Math.floor(box.x * width));
    const py = Math.max(0, Math.floor(box.y * height));
    if (px >= width || py >= height) continue;
    const pw = Math.max(1, Math.min(width - px, Math.ceil(box.width * width)));
    const ph = Math.max(1, Math.min(height - py, Math.ceil(box.height * height)));

    if (options.style === "pixelate") {
      pixelateRegion(context, px, py, pw, ph);
    } else {
      fillSolidRegion(context, px, py, pw, ph, fillColor, overlayLabel);
    }
  }
}

export const run: ToolRun<RedactSettings> = async (ctx): Promise<ToolResult> => {
  const input = ctx.input.files[0];
  if (!input) {
    throw new ToolError("no-files", "Choose a PDF to redact.", undefined, {
      messageRef: { key: "errors.noFiles" },
    });
  }
  const selection = validatePdfSelection([{ size: input.size }]);
  if (!selection.ok) throw new ToolError(selection.code, selection.message, undefined, selection.details);
  await validatePdfInput(input);

  const boxes = parseRedactions(ctx.settings.redactions);
  if (boxes.length === 0) {
    throw new ToolError("no-redactions", "Add at least one redaction area before running.", undefined, {
      messageRef: { key: "errors.noRedactions" },
    });
  }

  const style = normalizeStyle(ctx.settings.style);
  const fillColor = normalizeFillColor(ctx.settings.fillColor);
  const overlayLabel = (ctx.settings.overlayLabel ?? "").trim().slice(0, MAX_OVERLAY_LABEL_LENGTH);
  const dpi = normalizeDpi(ctx.settings.dpi);
  const flattenScope = normalizeFlattenScope(ctx.settings.flattenScope);
  const stripMetadata = ctx.settings.stripMetadata !== false;

  ctx.signal.throwIfAborted();
  const sourcePdf = await loadPdf(input);
  const pageCount = sourcePdf.getPageCount();
  enforcePageLimit(input, pageCount, false);

  const boxesByPage = new Map<number, RedactionBox[]>();
  for (const box of boxes) {
    if (!Number.isInteger(box.page) || box.page < 1 || box.page > pageCount) {
      throw new ToolError(
        "invalid-redaction-page",
        "A redaction area refers to a page that does not exist in this PDF.",
        undefined,
        { messageRef: { key: "errors.invalidPage" } },
      );
    }
    const existing = boxesByPage.get(box.page);
    if (existing) {
      existing.push(box);
    } else {
      boxesByPage.set(box.page, [box]);
    }
  }

  const pagesToRasterize =
    flattenScope === "all"
      ? Array.from({ length: pageCount }, (_, index) => index + 1)
      : [...boxesByPage.keys()].sort((a, b) => a - b);

  enforcePageLimit(input, pagesToRasterize.length, true);

  const { PDFDocument } = await import("pdf-lib");
  const output = await PDFDocument.create();
  const rasterizeSet = new Set(pagesToRasterize);

  // Copy all untouched pages in a single batched `copyPages` call so `pdf-lib`
  // shares font/image/XObject resources once instead of cloning them per page.
  const untouchedIndexes: number[] = [];
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    if (!rasterizeSet.has(pageNumber)) untouchedIndexes.push(pageNumber - 1);
  }
  const copiedByPage = new Map<number, Awaited<ReturnType<typeof output.copyPages>>[number]>();
  if (untouchedIndexes.length > 0) {
    ctx.signal.throwIfAborted();
    const copied = await output.copyPages(sourcePdf, untouchedIndexes);
    for (let i = 0; i < untouchedIndexes.length; i += 1) {
      copiedByPage.set(untouchedIndexes[i]! + 1, copied[i]!);
    }
  }

  let nextOutputPage = 1;
  const flushUntouchedUpTo = (limitExclusive: number) => {
    while (nextOutputPage < limitExclusive) {
      const copied = copiedByPage.get(nextOutputPage);
      if (copied) {
        output.addPage(copied);
        copiedByPage.delete(nextOutputPage);
      }
      nextOutputPage += 1;
    }
  };

  await forEachRenderedPdfPage(
    {
      file: input,
      selection: pagesToRasterize,
      dpi,
      background: "white",
      signal: ctx.signal,
      rasterLimit: false,
    },
    async (renderedPage) => {
      ctx.signal.throwIfAborted();
      flushUntouchedUpTo(renderedPage.pageNumber);

      ctx.progress({
        completed: renderedPage.pageNumber - 1,
        total: pageCount,
        stage: "Redacting PDF page",
        stageMessage: { key: "progress.redactingPdfPage" },
      });

      const pageBoxes = boxesByPage.get(renderedPage.pageNumber);
      if (pageBoxes && pageBoxes.length > 0) {
        const context = context2d(renderedPage.canvas);
        burnRedactionsOntoCanvas(context, renderedPage.canvas.width, renderedPage.canvas.height, pageBoxes, {
          style,
          fillColor,
          overlayLabel,
        });
      }

      const encoded = await encodeCanvas(renderedPage.canvas, "jpg", JPEG_QUALITY);
      const embedded = await output.embedJpg(encoded);
      const page = output.addPage([renderedPage.pointWidth, renderedPage.pointHeight]);
      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: renderedPage.pointWidth,
        height: renderedPage.pointHeight,
      });
      nextOutputPage = renderedPage.pageNumber + 1;

      ctx.progress({
        completed: renderedPage.pageNumber,
        total: pageCount,
        stage: "Building redacted PDF",
        stageMessage: { key: "progress.buildingRedactedPdf" },
      });
    },
  );

  flushUntouchedUpTo(pageCount + 1);

  if (stripMetadata) {
    output.setTitle("");
    output.setAuthor("");
    output.setSubject("");
    output.setKeywords([]);
    output.setCreator("");
    output.setProducer("");
  } else {
    const title = sourcePdf.getTitle();
    if (title) output.setTitle(title);
    const author = sourcePdf.getAuthor();
    if (author) output.setAuthor(author);
    const subject = sourcePdf.getSubject();
    if (subject) output.setSubject(subject);
    const creator = sourcePdf.getCreator();
    if (creator) output.setCreator(creator);
  }

  const bytes = await output.save({ updateFieldAppearances: false });

  const file = await ctx.writeArtifact({
    name: createOutputFilename(input.name, "pdf", "redacted"),
    mime: "application/pdf",
    source: bytes,
  });

  return {
    render: "files",
    files: [file],
    inputBytes: input.size,
    outputBytes: file.size,
  };
};

export default run;

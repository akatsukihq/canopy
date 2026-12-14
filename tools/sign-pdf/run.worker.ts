import { enforcePageLimit, loadPdf, validatePdfInput } from "../../lib/tool-framework/media/pdfDocument.ts";
import { createOutputFilename, validatePdfSelection } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import {
  decodePngDataUrl,
  hexToRgbUnit,
  parsePlacements,
  toWinAnsiSafe,
  type SignPdfSettings,
  type SignPlacement,
} from "./plan.ts";

export const run: ToolRun<SignPdfSettings> = async (ctx): Promise<ToolResult> => {
  const input = ctx.input.files[0];
  if (!input) {
    throw new ToolError("no-files", "Choose a PDF to sign.", undefined, {
      messageRef: { key: "errors.noFiles" },
    });
  }

  const selection = validatePdfSelection([{ size: input.size }]);
  if (!selection.ok) throw new ToolError(selection.code, selection.message, undefined, selection.details);
  await validatePdfInput(input);

  const placements = parsePlacements(ctx.settings.placementsJson);
  if (placements.length === 0) {
    throw new ToolError(
      "no-placements",
      "Place at least one signature or stamp on the PDF before signing.",
      undefined,
      {
        messageRef: { key: "errors.noPlacements" },
      },
    );
  }

  ctx.signal.throwIfAborted();
  ctx.progress({
    completed: 0,
    total: placements.length + 1,
    stage: "Loading PDF",
    stageMessage: { key: "progress.loadingPdf" },
  });

  const pdf = await loadPdf(input);
  const pageCount = pdf.getPageCount();
  enforcePageLimit(input, pageCount, false);

  for (const placement of placements) {
    if (placement.pageIndex < 0 || placement.pageIndex >= pageCount) {
      throw new ToolError("invalid-page", "A signature or stamp references a page outside this PDF.", undefined, {
        messageRef: { key: "errors.invalidPage" },
      });
    }
  }

  const { LineCapStyle, StandardFonts, rgb } = await import("pdf-lib");
  const font = await pdf.embedFont(StandardFonts.Helvetica);

  const embeddedImages = new Map<string, Awaited<ReturnType<typeof pdf.embedPng>>>();
  const pages = pdf.getPages();
  const affectedPages = new Set<number>();

  for (let index = 0; index < placements.length; index += 1) {
    ctx.signal.throwIfAborted();
    const placement = placements[index]!;
    const page = pages[placement.pageIndex]!;
    affectedPages.add(placement.pageIndex + 1);

    ctx.progress({
      completed: index,
      total: placements.length + 1,
      stage: "Applying signatures and stamps",
      stageMessage: { key: "progress.applyingPlacements" },
    });

    const crop = page.getCropBox();
    const pageWidth = crop.width || page.getWidth();
    const pageHeight = crop.height || page.getHeight();
    const originX = crop.x ?? 0;
    const originY = crop.y ?? 0;

    const boxX = originX + placement.x * pageWidth;
    const boxW = placement.width * pageWidth;
    const boxH = placement.height * pageHeight;
    const boxY = originY + (1 - placement.y - placement.height) * pageHeight;

    if (placement.kind === "signature" && placement.dataUrl) {
      let embedded = embeddedImages.get(placement.dataUrl);
      if (!embedded) {
        const pngBytes = decodePngDataUrl(placement.dataUrl);
        if (!pngBytes) {
          throw new ToolError("invalid-signature", "A signature image could not be decoded.", undefined, {
            messageRef: { key: "errors.invalidSignature" },
          });
        }
        embedded = await pdf.embedPng(pngBytes);
        embeddedImages.set(placement.dataUrl, embedded);
      }

      // Fit image inside the placement box while preserving aspect ratio (object-contain).
      const imageRatio = embedded.width / Math.max(1, embedded.height);
      const boxRatio = boxW / Math.max(1, boxH);
      let drawW = boxW;
      let drawH = boxH;
      if (imageRatio > boxRatio) {
        drawH = boxW / imageRatio;
      } else {
        drawW = boxH * imageRatio;
      }
      const drawX = boxX + (boxW - drawW) / 2;
      const drawY = boxY + (boxH - drawH) / 2;

      page.drawImage(embedded, {
        x: drawX,
        y: drawY,
        width: drawW,
        height: drawH,
      });
      continue;
    }

    const { r, g, b } = hexToRgbUnit(placement.color ?? "#111827");
    const ink = rgb(r, g, b);

    if (placement.kind === "checkmark") {
      // Draw a crisp vector checkmark centered inside the box.
      const size = Math.min(boxW, boxH);
      const cx = boxX + boxW / 2;
      const cy = boxY + boxH / 2;
      const leftX = cx - size * 0.34;
      const midX = cx - size * 0.08;
      const rightX = cx + size * 0.36;
      const leftY = cy - size * 0.02;
      const bottomY = cy - size * 0.28;
      const topY = cy + size * 0.3;
      const thickness = Math.max(1.6, Math.min(6, size * 0.14));

      page.drawLine({
        start: { x: leftX, y: leftY },
        end: { x: midX, y: bottomY },
        thickness,
        color: ink,
        lineCap: LineCapStyle.Round,
      });
      page.drawLine({
        start: { x: midX, y: bottomY },
        end: { x: rightX, y: topY },
        thickness,
        color: ink,
        lineCap: LineCapStyle.Round,
      });
      continue;
    }

    // Text or date placement.
    const rawText = (placement.text ?? "").trim();
    if (!rawText) continue;
    const safeText = toWinAnsiSafe(rawText);
    if (!safeText) continue;

    const paddingX = Math.min(6, boxW * 0.06);
    const maxWidth = Math.max(8, boxW - paddingX * 2);
    let fontSize = Math.max(7, Math.min(48, boxH * 0.62));
    const measured = font.widthOfTextAtSize(safeText, fontSize);
    if (measured > maxWidth && measured > 0) {
      fontSize = Math.max(6, (fontSize * maxWidth) / measured);
    }
    const textHeight = font.heightAtSize(fontSize, { descender: false });
    const baselineY = boxY + (boxH - textHeight) / 2;

    page.drawText(safeText, {
      x: boxX + paddingX,
      y: baselineY,
      size: fontSize,
      font,
      color: ink,
    });
  }

  ctx.signal.throwIfAborted();
  ctx.progress({
    completed: placements.length,
    total: placements.length + 1,
    stage: "Saving signed PDF",
    stageMessage: { key: "progress.savingPdf" },
  });

  const bytes = await pdf.save({ updateFieldAppearances: false });
  const artifact = await ctx.writeArtifact({
    name: createOutputFilename(input.name, "pdf", "signed"),
    mime: "application/pdf",
    source: bytes,
  });

  const signatureCount = placements.filter((item: SignPlacement) => item.kind === "signature").length;
  const stampCount = placements.length - signatureCount;

  return {
    render: "files",
    files: [artifact],
    inputBytes: input.size,
    outputBytes: artifact.size,
    stats: [
      {
        label: "Signatures",
        labelMessage: { key: "stats.signatures" },
        value: String(signatureCount),
      },
      {
        label: "Stamps",
        labelMessage: { key: "stats.stamps" },
        value: String(stampCount),
      },
      {
        label: "Pages signed",
        labelMessage: { key: "stats.pagesSigned" },
        value: `${affectedPages.size} / ${pageCount}`,
      },
    ],
  };
};

export default run;

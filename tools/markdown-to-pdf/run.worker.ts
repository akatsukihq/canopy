import { formatBytes } from "../../utils/bytes.ts";
import type { PDFFont, PDFPage } from "pdf-lib";

import { sanitizeBaseName } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import {
  extractFirstHeadingText,
  parseMarkdownOrHtml,
  type DocBlock,
  type DocListBlock,
  type InlineRun,
} from "./parser.ts";

export type MarkdownToPdfSettings = {
  readonly pageSize: "A4" | "Letter" | "Legal";
  readonly margin: "normal" | "narrow" | "wide";
  readonly fontFamily: "helvetica" | "times" | "courier";
  readonly fontSize: number;
  readonly includePageNumbers: boolean;
  readonly documentTitle: string;
};

const PAGE_SIZES: Record<MarkdownToPdfSettings["pageSize"], readonly [number, number]> = {
  A4: [595.28, 841.89],
  Letter: [612, 792],
  Legal: [612, 1008],
};

const MARGINS: Record<MarkdownToPdfSettings["margin"], number> = {
  narrow: 36,
  normal: 56,
  wide: 72,
};

type FontSet = {
  readonly regular: PDFFont;
  readonly bold: PDFFont;
  readonly italic: PDFFont;
  readonly boldItalic: PDFFont;
  readonly mono: PDFFont;
};

type StyledChunk = {
  readonly text: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly code: boolean;
  readonly link?: string;
};

type WrappedLine = {
  readonly chunks: readonly StyledChunk[];
};

/**
 * Standard PDF Type-1 fonts use WinAnsi encoding. Map common Unicode typography
 * to safe WinAnsi equivalents and drop unsupported glyphs gracefully.
 */
function toWinAnsi(value: string): string {
  const mapped = value
    .replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/\u2013/g, "-")
    .replace(/\u2014/g, "--")
    .replace(/\u2026/g, "...")
    .replace(/\u2022/g, "*")
    .replace(/\u00A0/g, " ")
    .replace(/\u2192/g, "->")
    .replace(/\u2190/g, "<-")
    .replace(/\u2713|\u2714/g, "[x]")
    .replace(/\t/g, "  ");
  let output = "";
  for (const ch of mapped) {
    const code = ch.charCodeAt(0);
    if (code === 0x0a || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      output += ch;
    }
  }
  return output;
}

function pickFont(fonts: FontSet, chunk: { bold?: boolean; italic?: boolean; code?: boolean }): PDFFont {
  if (chunk.code) return fonts.mono;
  if (chunk.bold && chunk.italic) return fonts.boldItalic;
  if (chunk.bold) return fonts.bold;
  if (chunk.italic) return fonts.italic;
  return fonts.regular;
}

function splitWordToFit(word: string, font: PDFFont, size: number, maxWidth: number): string[] {
  if (font.widthOfTextAtSize(word, size) <= maxWidth) return [word];
  const parts: string[] = [];
  let current = "";
  for (const ch of word) {
    const candidate = current + ch;
    if (current && font.widthOfTextAtSize(candidate, size) > maxWidth) {
      parts.push(current);
      current = ch;
    } else {
      current = candidate;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function wrapRuns(
  runs: readonly InlineRun[],
  fonts: FontSet,
  baseSize: number,
  maxWidth: number,
  forceBold = false,
): WrappedLine[] {
  const lines: WrappedLine[] = [];
  let currentLine: StyledChunk[] = [];
  let currentWidth = 0;

  const pushLine = () => {
    // Trim trailing spaces on the line.
    while (currentLine.length > 0 && currentLine[currentLine.length - 1]!.text.trim() === "") {
      currentLine.pop();
    }
    lines.push({ chunks: currentLine });
    currentLine = [];
    currentWidth = 0;
  };

  for (const run of runs) {
    const safeText = toWinAnsi(run.text);
    if (!safeText) continue;
    const bold = forceBold || Boolean(run.bold);
    const italic = Boolean(run.italic);
    const code = Boolean(run.code);
    const font = pickFont(fonts, { bold, italic, code });
    const effectiveSize = code ? Math.max(8, baseSize * 0.92) : baseSize;

    const segments = safeText.split("\n");
    for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
      if (segIdx > 0) {
        pushLine();
      }
      const segment = segments[segIdx]!;
      const tokens = segment.match(/\s+|\S+/g) ?? [];

      for (const token of tokens) {
        const isSpace = /^\s+$/.test(token);
        if (isSpace) {
          if (currentLine.length === 0) continue;
          const spaceText = " ";
          const w = font.widthOfTextAtSize(spaceText, effectiveSize);
          if (currentWidth + w <= maxWidth) {
            currentLine.push({ text: spaceText, bold, italic, code, link: run.link });
            currentWidth += w;
          }
          continue;
        }

        const pieces = splitWordToFit(token, font, effectiveSize, maxWidth);
        for (const piece of pieces) {
          const pieceWidth = font.widthOfTextAtSize(piece, effectiveSize) + (code ? 4 : 0);
          if (currentLine.length > 0 && currentWidth + pieceWidth > maxWidth) {
            pushLine();
          }
          currentLine.push({ text: piece, bold, italic, code, link: run.link });
          currentWidth += pieceWidth;
        }
      }
    }
  }

  if (currentLine.length > 0 || lines.length === 0) {
    pushLine();
  }
  return lines;
}

export const run: ToolRun<MarkdownToPdfSettings> = async (ctx): Promise<ToolResult> => {
  const source = ctx.input.text.trim();
  if (!source) {
    throw new ToolError("empty-document", "Enter Markdown or HTML content to generate a PDF.", undefined, {
      messageRef: { key: "errors.emptyDocument" },
    });
  }
  ctx.signal.throwIfAborted();

  ctx.progress({
    completed: 0,
    total: 3,
    stage: "Parsing Markdown document",
    stageMessage: { key: "progress.parsing" },
  });

  const blocks = await parseMarkdownOrHtml(source);
  if (blocks.length === 0) {
    throw new ToolError("empty-document", "Enter Markdown or HTML content to generate a PDF.", undefined, {
      messageRef: { key: "errors.emptyDocument" },
    });
  }

  ctx.signal.throwIfAborted();
  ctx.progress({
    completed: 1,
    total: 3,
    stage: "Laying out PDF pages",
    stageMessage: { key: "progress.rendering" },
  });

  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();

  const sizeKey: MarkdownToPdfSettings["pageSize"] =
    ctx.settings.pageSize === "Letter" || ctx.settings.pageSize === "Legal" ? ctx.settings.pageSize : "A4";
  const [pageWidth, pageHeight] = PAGE_SIZES[sizeKey];

  const marginKey: MarkdownToPdfSettings["margin"] =
    ctx.settings.margin === "narrow" || ctx.settings.margin === "wide" ? ctx.settings.margin : "normal";
  const margin = MARGINS[marginKey];

  const bodySize = Math.min(16, Math.max(9, Number.isFinite(ctx.settings.fontSize) ? ctx.settings.fontSize : 11));
  const includePageNumbers = ctx.settings.includePageNumbers !== false;
  const footerReserve = includePageNumbers ? 24 : 0;
  const bottomLimit = margin + footerReserve;
  const contentWidth = pageWidth - margin * 2;

  const family =
    ctx.settings.fontFamily === "times" || ctx.settings.fontFamily === "courier"
      ? ctx.settings.fontFamily
      : "helvetica";

  const fontMap = {
    helvetica: [
      StandardFonts.Helvetica,
      StandardFonts.HelveticaBold,
      StandardFonts.HelveticaOblique,
      StandardFonts.HelveticaBoldOblique,
    ],
    times: [
      StandardFonts.TimesRoman,
      StandardFonts.TimesRomanBold,
      StandardFonts.TimesRomanItalic,
      StandardFonts.TimesRomanBoldItalic,
    ],
    courier: [
      StandardFonts.Courier,
      StandardFonts.CourierBold,
      StandardFonts.CourierOblique,
      StandardFonts.CourierBoldOblique,
    ],
  } as const;

  const [regName, boldName, italicName, boldItalicName] = fontMap[family];
  const fonts: FontSet = {
    regular: await pdf.embedFont(regName),
    bold: await pdf.embedFont(boldName),
    italic: await pdf.embedFont(italicName),
    boldItalic: await pdf.embedFont(boldItalicName),
    mono: await pdf.embedFont(StandardFonts.Courier),
  };

  const inkPrimary = rgb(0.1, 0.11, 0.13);
  const inkHeading = rgb(0.06, 0.07, 0.09);
  const inkMuted = rgb(0.38, 0.41, 0.46);
  const inkLink = rgb(0, 0.4, 1);
  const borderSubtle = rgb(0.84, 0.86, 0.89);
  const accentBar = rgb(0, 0.4, 1);
  const codeBg = rgb(0.95, 0.96, 0.97);
  const headerBg = rgb(0.93, 0.95, 0.98);

  let page: PDFPage = pdf.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - margin;

  const startNewPage = () => {
    page = pdf.addPage([pageWidth, pageHeight]);
    cursorY = pageHeight - margin;
  };

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < bottomLimit) {
      startNewPage();
    }
  };

  const drawWrappedLine = (
    line: WrappedLine,
    startX: number,
    baselineY: number,
    size: number,
    color: ReturnType<typeof rgb>,
  ) => {
    let x = startX;
    for (const chunk of line.chunks) {
      const font = pickFont(fonts, chunk);
      const effectiveSize = chunk.code ? Math.max(8, size * 0.92) : size;
      const textWidth = font.widthOfTextAtSize(chunk.text, effectiveSize);

      if (chunk.code) {
        page.drawRectangle({
          x: x - 1,
          y: baselineY - effectiveSize * 0.22,
          width: textWidth + 4,
          height: effectiveSize * 1.18,
          color: codeBg,
        });
        x += 1.5;
      }

      const drawColor = chunk.link ? inkLink : color;
      page.drawText(chunk.text, {
        x,
        y: baselineY,
        size: effectiveSize,
        font,
        color: drawColor,
      });

      if (chunk.link) {
        page.drawLine({
          start: { x, y: baselineY - 1.5 },
          end: { x: x + textWidth, y: baselineY - 1.5 },
          thickness: 0.6,
          color: inkLink,
        });
      }

      x += textWidth + (chunk.code ? 2.5 : 0);
    }
  };

  const renderList = (list: DocListBlock, indent: number, maxW: number, color: ReturnType<typeof rgb>) => {
    const lineHeight = bodySize * 1.48;
    const bulletGap = 16;

    list.items.forEach((item, index) => {
      const marker = list.ordered ? `${list.start + index}.` : "•";
      const safeMarker = toWinAnsi(marker) || "-";
      const lines = wrapRuns(item.runs, fonts, bodySize, Math.max(60, maxW - bulletGap));

      lines.forEach((line, lineIndex) => {
        ensureSpace(lineHeight);
        const baselineY = cursorY - bodySize;
        if (lineIndex === 0) {
          page.drawText(safeMarker, {
            x: margin + indent,
            y: baselineY,
            size: bodySize,
            font: fonts.bold,
            color,
          });
        }
        drawWrappedLine(line, margin + indent + bulletGap, baselineY, bodySize, color);
        cursorY -= lineHeight;
      });

      cursorY -= bodySize * 0.25;
      for (const sub of item.subLists) {
        renderList(sub, indent + 18, Math.max(60, maxW - 18), color);
      }
    });
  };

  const renderBlocks = (list: readonly DocBlock[], indent = 0, muted = false) => {
    const availWidth = Math.max(80, contentWidth - indent);
    const defaultColor = muted ? inkMuted : inkPrimary;

    for (const block of list) {
      ctx.signal.throwIfAborted();

      switch (block.kind) {
        case "heading": {
          const scales = [0, 1.95, 1.55, 1.32, 1.16, 1.06, 1.0] as const;
          const size = Math.round(bodySize * scales[block.level]! * 10) / 10;
          const lineHeight = size * 1.32;
          const topSpace = cursorY < pageHeight - margin - 2 ? (block.level <= 2 ? size * 0.85 : size * 0.65) : 0;
          const lines = wrapRuns(block.runs, fonts, size, availWidth, true);
          const blockHeight = lines.length * lineHeight;

          // Keep headings together with at least 2 lines of following text.
          ensureSpace(topSpace + blockHeight + bodySize * 2.4);
          cursorY -= topSpace;

          for (const line of lines) {
            const baselineY = cursorY - size;
            drawWrappedLine(line, margin + indent, baselineY, size, inkHeading);
            cursorY -= lineHeight;
          }

          if (block.level <= 2) {
            cursorY -= 3;
            page.drawLine({
              start: { x: margin + indent, y: cursorY },
              end: { x: margin + indent + availWidth, y: cursorY },
              thickness: block.level === 1 ? 1.1 : 0.6,
              color: borderSubtle,
            });
            cursorY -= bodySize * 0.55;
          } else {
            cursorY -= bodySize * 0.35;
          }
          break;
        }

        case "paragraph": {
          const lineHeight = bodySize * 1.48;
          const lines = wrapRuns(block.runs, fonts, bodySize, availWidth);
          for (const line of lines) {
            ensureSpace(lineHeight);
            const baselineY = cursorY - bodySize;
            drawWrappedLine(line, margin + indent, baselineY, bodySize, defaultColor);
            cursorY -= lineHeight;
          }
          cursorY -= bodySize * 0.65;
          break;
        }

        case "list": {
          renderList(block, indent, availWidth, defaultColor);
          cursorY -= bodySize * 0.4;
          break;
        }

        case "blockquote": {
          const quoteIndent = indent + 14;
          const startPage = page;
          const startY = cursorY;
          renderBlocks(block.blocks, quoteIndent, true);
          const endY = cursorY + bodySize * 0.35;
          if (page === startPage && startY > endY) {
            page.drawRectangle({
              x: margin + indent + 2,
              y: endY,
              width: 2.5,
              height: startY - endY,
              color: accentBar,
            });
          } else {
            // Quote spanned a page break; draw accent bar on current page portion.
            const topOfCurrent = pageHeight - margin;
            if (topOfCurrent > endY) {
              page.drawRectangle({
                x: margin + indent + 2,
                y: endY,
                width: 2.5,
                height: topOfCurrent - endY,
                color: accentBar,
              });
            }
          }
          cursorY -= bodySize * 0.35;
          break;
        }

        case "code": {
          const codeSize = Math.max(8, bodySize - 1.5);
          const codeLineHeight = codeSize * 1.42;
          const padX = 10;
          const padY = 8;
          const innerWidth = Math.max(60, availWidth - padX * 2);

          const rawLines = block.text.split("\n");
          const wrappedCodeLines: string[] = [];
          for (const rawLine of rawLines) {
            const safe = toWinAnsi(rawLine);
            if (!safe) {
              wrappedCodeLines.push("");
              continue;
            }
            const parts = splitWordToFit(safe, fonts.mono, codeSize, innerWidth);
            wrappedCodeLines.push(...parts);
          }

          let idx = 0;
          while (idx < wrappedCodeLines.length) {
            ensureSpace(codeLineHeight + padY * 2);
            const maxFitLines = Math.max(1, Math.floor((cursorY - bottomLimit - padY * 2) / codeLineHeight));
            const slice = wrappedCodeLines.slice(idx, idx + maxFitLines);
            const boxHeight = slice.length * codeLineHeight + padY * 2;
            const boxY = cursorY - boxHeight;

            page.drawRectangle({
              x: margin + indent,
              y: boxY,
              width: availWidth,
              height: boxHeight,
              color: codeBg,
              borderColor: borderSubtle,
              borderWidth: 0.7,
            });

            let lineY = cursorY - padY - codeSize;
            for (const codeLine of slice) {
              if (codeLine) {
                page.drawText(codeLine, {
                  x: margin + indent + padX,
                  y: lineY,
                  size: codeSize,
                  font: fonts.mono,
                  color: inkPrimary,
                });
              }
              lineY -= codeLineHeight;
            }

            cursorY = boxY - bodySize * 0.75;
            idx += slice.length;
            if (idx < wrappedCodeLines.length) {
              startNewPage();
            }
          }
          break;
        }

        case "table": {
          const colCount = Math.max(1, block.headers.length);
          const colWidth = availWidth / colCount;
          const cellPadX = 6;
          const cellPadY = 5;
          const cellSize = Math.max(8.5, bodySize - 0.5);
          const cellLineHeight = cellSize * 1.35;

          const drawRow = (cells: readonly (readonly InlineRun[])[], isHeader: boolean) => {
            const wrappedCells = cells.map((cell) =>
              wrapRuns(cell, fonts, cellSize, Math.max(24, colWidth - cellPadX * 2), isHeader),
            );
            const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
            const rowHeight = maxLines * cellLineHeight + cellPadY * 2;
            ensureSpace(rowHeight);
            const rowBottom = cursorY - rowHeight;

            page.drawRectangle({
              x: margin + indent,
              y: rowBottom,
              width: availWidth,
              height: rowHeight,
              color: isHeader ? headerBg : undefined,
              borderColor: borderSubtle,
              borderWidth: 0.6,
            });

            for (let col = 0; col < colCount; col += 1) {
              const cellX = margin + indent + col * colWidth;
              if (col > 0) {
                page.drawLine({
                  start: { x: cellX, y: rowBottom },
                  end: { x: cellX, y: cursorY },
                  thickness: 0.5,
                  color: borderSubtle,
                });
              }
              const cellLines = wrappedCells[col] ?? [];
              let textY = cursorY - cellPadY - cellSize;
              for (const line of cellLines) {
                drawWrappedLine(line, cellX + cellPadX, textY, cellSize, isHeader ? inkHeading : defaultColor);
                textY -= cellLineHeight;
              }
            }

            cursorY = rowBottom;
          };

          drawRow(block.headers, true);
          for (const row of block.rows) {
            drawRow(row, false);
          }
          cursorY -= bodySize * 0.8;
          break;
        }

        case "hr": {
          ensureSpace(16);
          cursorY -= 6;
          page.drawLine({
            start: { x: margin + indent, y: cursorY },
            end: { x: margin + indent + availWidth, y: cursorY },
            thickness: 0.8,
            color: borderSubtle,
          });
          cursorY -= 12;
          break;
        }
      }
    }
  };

  renderBlocks(blocks);

  const allPages = pdf.getPages();
  const totalPages = allPages.length;

  if (includePageNumbers) {
    const footerSize = 9;
    allPages.forEach((p, idx) => {
      const label = `Page ${idx + 1} of ${totalPages}`;
      const labelWidth = fonts.regular.widthOfTextAtSize(label, footerSize);
      p.drawText(label, {
        x: (pageWidth - labelWidth) / 2,
        y: Math.max(16, margin * 0.45),
        size: footerSize,
        font: fonts.regular,
        color: inkMuted,
      });
    });
  }

  const resolvedTitle = ctx.settings.documentTitle.trim() || extractFirstHeadingText(blocks);
  if (resolvedTitle) {
    pdf.setTitle(toWinAnsi(resolvedTitle));
  }

  ctx.signal.throwIfAborted();
  ctx.progress({
    completed: 2,
    total: 3,
    stage: "Finalizing PDF",
    stageMessage: { key: "progress.saving" },
  });

  const bytes = await pdf.save({ updateFieldAppearances: false });
  const baseName = sanitizeBaseName(resolvedTitle || "document", "document");
  const artifact = await ctx.writeArtifact({
    name: `${baseName}.pdf`,
    mime: "application/pdf",
    source: bytes,
  });

  return {
    render: "files",
    files: [artifact],
    outputBytes: artifact.size,
    stats: [
      {
        label: "Pages",
        labelMessage: { key: "stats.pages" },
        value: String(totalPages),
      },
      {
        label: "Page size",
        labelMessage: { key: "stats.pageSize" },
        value: sizeKey,
      },
      {
        label: "File size",
        labelMessage: { key: "stats.fileSize" },
        value: formatBytes(artifact.size),
      },
    ],
  };
};

export default run;

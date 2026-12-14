import { openPdfInspectionSession } from "../../lib/tool-framework/media/pdfRender.ts";
import { createOutputFilename, parsePageRange } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult, ToolValidationIssue } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { INSPECT_THUMBNAIL_WIDTH } from "../../lib/tool-framework/workerProtocol.ts";
import { reconstructPdfDocumentText, type PageTextGeometry, type PdfTextOutputFormat } from "./extract.ts";

type Settings = {
  readonly outputFormat: PdfTextOutputFormat;
  readonly includePageHeaders: boolean;
  readonly pageRange: string;
};

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const file = ctx.input.files[0];
  if (!file) {
    throw new ToolError("no-files", "Choose a PDF to extract text from.", undefined, {
      messageRef: { key: "errors.noFiles" },
    });
  }

  ctx.signal.throwIfAborted();
  const outputFormat: PdfTextOutputFormat = ctx.settings.outputFormat === "text" ? "text" : "markdown";
  const includePageHeaders = Boolean(ctx.settings.includePageHeaders);
  const rawRange = ctx.settings.pageRange.trim();

  ctx.progress({
    completed: 0,
    total: 1,
    stage: "Opening PDF",
    stageMessage: { key: "progress.openingPdf" },
  });

  const session = await openPdfInspectionSession(file, INSPECT_THUMBNAIL_WIDTH, ctx.signal);
  try {
    let targetPages: number[];
    if (rawRange) {
      const parsed = parsePageRange(rawRange, session.pageCount);
      if (!parsed.ok) {
        throw new ToolError(parsed.code, parsed.message, undefined, parsed.details);
      }
      targetPages = parsed.pages;
    } else {
      targetPages = Array.from({ length: session.pageCount }, (_, index) => index + 1);
    }

    const geometryByPage = new Map(session.pages.map((entry) => [entry.pageNumber, entry] as const));
    const extractedPages: PageTextGeometry[] = [];

    for (let index = 0; index < targetPages.length; index += 1) {
      ctx.signal.throwIfAborted();
      const pageNumber = targetPages[index];
      ctx.progress({
        completed: index,
        total: targetPages.length,
        stage: `Extracting page ${pageNumber} of ${session.pageCount}`,
        stageMessage: {
          key: "progress.extractingPage",
          values: { page: pageNumber, total: session.pageCount },
        },
      });
      const [pageText] = await session.extractText([pageNumber]);
      const dimensions = geometryByPage.get(pageNumber);
      extractedPages.push({
        pageNumber,
        pageWidth: dimensions?.pageWidth ?? 612,
        pageHeight: dimensions?.pageHeight ?? 792,
        items: pageText?.items ?? [],
      });
    }

    const { text, rawTextLength, wordCount } = reconstructPdfDocumentText(extractedPages, {
      outputFormat,
      includePageHeaders,
    });

    const issues: ToolValidationIssue[] = [];
    if (rawTextLength === 0) {
      issues.push({
        target: "input",
        message: "No selectable text was found in the selected pages. If this is a scanned PDF, try PDF OCR instead.",
        messageRef: { key: "issues.noSelectableText" },
      });
    }

    ctx.progress({
      completed: targetPages.length,
      total: targetPages.length,
      stage: "Extraction complete",
      stageMessage: { key: "progress.complete" },
    });

    return {
      render: "text",
      text,
      language: outputFormat === "markdown" ? "markdown" : undefined,
      downloadName: createOutputFilename(file.name, outputFormat === "markdown" ? "md" : "txt", "extracted"),
      stats: [
        {
          label: "Pages extracted",
          labelMessage: { key: "stats.pagesExtracted" },
          value:
            targetPages.length === session.pageCount
              ? `${targetPages.length}`
              : `${targetPages.length} / ${session.pageCount}`,
        },
        { label: "Words", labelMessage: { key: "stats.words" }, value: wordCount.toLocaleString() },
        { label: "Characters", labelMessage: { key: "stats.characters" }, value: rawTextLength.toLocaleString() },
      ],
      ...(issues.length > 0 ? { issues } : {}),
    };
  } finally {
    await session.close();
  }
};

export default run;

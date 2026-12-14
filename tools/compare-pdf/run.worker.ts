import { openPdfInspectionSession } from "../../lib/tool-framework/media/pdfRender.ts";
import { sanitizeBaseName } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult, ToolValidationIssue } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun, type ToolRunFile } from "../../lib/tool-framework/run.ts";
import { INSPECT_THUMBNAIL_WIDTH } from "../../lib/tool-framework/workerProtocol.ts";
import { comparePdfPages, type ExtractedPdfPage } from "./compare.ts";

type Settings = {
  readonly ignoreWhitespace: boolean;
  readonly includePageMarkers: boolean;
};

async function extractDocumentPages(
  file: ToolRunFile,
  signal: AbortSignal,
  onPageProgress: (completed: number, total: number) => void,
): Promise<ExtractedPdfPage[]> {
  const session = await openPdfInspectionSession(file, INSPECT_THUMBNAIL_WIDTH, signal);
  try {
    const geometryByPage = new Map(session.pages.map((entry) => [entry.pageNumber, entry] as const));
    const pages: ExtractedPdfPage[] = [];
    for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
      signal.throwIfAborted();
      onPageProgress(pageNumber - 1, session.pageCount);
      const [pageText] = await session.extractText([pageNumber]);
      const dims = geometryByPage.get(pageNumber);
      pages.push({
        pageNumber,
        pageWidth: dims?.pageWidth ?? 612,
        pageHeight: dims?.pageHeight ?? 792,
        items: pageText?.items ?? [],
      });
    }
    onPageProgress(session.pageCount, session.pageCount);
    return pages;
  } finally {
    await session.close();
  }
}

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  if (ctx.input.files.length !== 2) {
    throw new ToolError(
      "two-files-required",
      "Select exactly two PDF files to compare.",
      "Add both an original PDF and a revised PDF, then run the comparison again.",
      {
        messageRef: { key: "errors.twoFilesRequired" },
        recoveryMessage: { key: "recovery.twoFilesRequired" },
      },
    );
  }

  const [leftFile, rightFile] = ctx.input.files;
  ctx.signal.throwIfAborted();

  ctx.progress({
    completed: 0,
    total: 100,
    stage: "Reading original PDF",
    stageMessage: { key: "progress.readingOriginal" },
  });

  const leftPages = await extractDocumentPages(leftFile, ctx.signal, (done, total) => {
    const ratio = total > 0 ? done / total : 1;
    ctx.progress({
      completed: Math.round(ratio * 45),
      total: 100,
      stage: `Extracting original PDF (${Math.min(done + 1, total)}/${total})`,
      stageMessage: {
        key: "progress.extractingOriginal",
        values: { page: Math.min(done + 1, total), total },
      },
    });
  });

  ctx.signal.throwIfAborted();

  const rightPages = await extractDocumentPages(rightFile, ctx.signal, (done, total) => {
    const ratio = total > 0 ? done / total : 1;
    ctx.progress({
      completed: 45 + Math.round(ratio * 45),
      total: 100,
      stage: `Extracting revised PDF (${Math.min(done + 1, total)}/${total})`,
      stageMessage: {
        key: "progress.extractingRevised",
        values: { page: Math.min(done + 1, total), total },
      },
    });
  });

  ctx.signal.throwIfAborted();
  ctx.progress({
    completed: 92,
    total: 100,
    stage: "Computing line-by-line diff",
    stageMessage: { key: "progress.computingDiff" },
  });

  const comparison = comparePdfPages(leftPages, rightPages, {
    ignoreWhitespace: Boolean(ctx.settings.ignoreWhitespace),
    includePageMarkers: Boolean(ctx.settings.includePageMarkers),
  });

  const issues: ToolValidationIssue[] = [];
  if (comparison.leftCharCount === 0 || comparison.rightCharCount === 0) {
    issues.push({
      target: "input",
      message:
        "One or both PDFs contain no selectable text. If these are scanned documents, run PDF OCR first to compare their text.",
      messageRef: { key: "issues.noSelectableText" },
    });
  }

  const leftStem = sanitizeBaseName(leftFile.name.replace(/\.[^.]+$/, ""), "original");
  const rightStem = sanitizeBaseName(rightFile.name.replace(/\.[^.]+$/, ""), "revised");
  const hasChanges = comparison.added > 0 || comparison.removed > 0;

  ctx.progress({
    completed: 100,
    total: 100,
    stage: "Comparison complete",
    stageMessage: { key: "progress.complete" },
  });

  return {
    render: "diff",
    lines: comparison.lines,
    leftLabel: leftFile.name,
    rightLabel: rightFile.name,
    downloadName: `${leftStem}-vs-${rightStem}.diff.txt`,
    stats: [
      {
        label: "Added lines",
        labelMessage: { key: "stats.addedLines" },
        value: `+${comparison.added.toLocaleString()}`,
      },
      {
        label: "Removed lines",
        labelMessage: { key: "stats.removedLines" },
        value: `−${comparison.removed.toLocaleString()}`,
      },
      {
        label: "Original pages",
        labelMessage: { key: "stats.originalPages" },
        value: `${leftPages.length}`,
      },
      {
        label: "Revised pages",
        labelMessage: { key: "stats.revisedPages" },
        value: `${rightPages.length}`,
      },
    ],
    verdict: {
      level: "ok",
      label: hasChanges
        ? `${comparison.added.toLocaleString()} ${comparison.added === 1 ? "line" : "lines"} added · ${comparison.removed.toLocaleString()} ${comparison.removed === 1 ? "line" : "lines"} removed`
        : "No text differences found",
      labelMessage: hasChanges
        ? { key: "verdict.changed", values: { added: comparison.added, removed: comparison.removed } }
        : { key: "verdict.identical" },
      detail: `Original: ${leftPages.length} ${leftPages.length === 1 ? "page" : "pages"} · Revised: ${rightPages.length} ${rightPages.length === 1 ? "page" : "pages"}`,
      detailMessage: {
        key: "verdict.pageSummary",
        values: { leftPages: leftPages.length, rightPages: rightPages.length },
      },
    },
    ...(issues.length > 0 ? { issues } : {}),
  };
};

export default run;

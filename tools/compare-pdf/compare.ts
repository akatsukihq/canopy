import { diffLines } from "../../lib/devtools/shared/line-diff.ts";
import type { ToolDiffLine } from "../../lib/tool-framework/result.ts";
import type { ToolPageTextItem } from "../../lib/tool-framework/workerProtocol.ts";

const MAX_ALIGNMENT_CELLS = 4_000_000;

export type ExtractedPdfPage = {
  readonly pageNumber: number;
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly items: readonly ToolPageTextItem[];
};

export type PdfCompareOptions = {
  readonly ignoreWhitespace: boolean;
  readonly includePageMarkers: boolean;
};

export function extractPageLines(page: ExtractedPdfPage, ignoreWhitespace: boolean): string[] {
  const positioned = page.items
    .filter((item) => item.str.length > 0)
    .map((item) => {
      const topPt = item.y * page.pageHeight;
      const heightPt = Math.max(4, item.height * page.pageHeight);
      const leftPt = item.x * page.pageWidth;
      const widthPt = Math.max(0, item.width * page.pageWidth);
      return {
        str: item.str,
        topPt,
        centerPt: topPt + heightPt / 2,
        leftPt,
        rightPt: leftPt + widthPt,
        fontPt: heightPt / 1.05,
      };
    });

  if (positioned.length === 0) return [];
  positioned.sort((a, b) => a.topPt - b.topPt || a.leftPt - b.leftPt);

  const buckets: (typeof positioned)[] = [];
  for (const item of positioned) {
    let matched: typeof positioned | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (let index = buckets.length - 1; index >= Math.max(0, buckets.length - 6); index -= 1) {
      const bucket = buckets[index];
      const refCenter = bucket.reduce((sum, entry) => sum + entry.centerPt, 0) / bucket.length;
      const refFont = bucket.reduce((sum, entry) => sum + entry.fontPt, 0) / bucket.length;
      const tolerance = Math.max(2.5, Math.min(refFont, item.fontPt) * 0.45);
      const distance = Math.abs(item.centerPt - refCenter);
      if (distance <= tolerance && distance < bestDistance) {
        bestDistance = distance;
        matched = bucket;
      }
    }

    if (matched) {
      matched.push(item);
    } else {
      buckets.push([item]);
    }
  }

  const lines: string[] = [];
  for (const bucket of buckets) {
    bucket.sort((a, b) => a.leftPt - b.leftPt);
    let line = "";
    let prevRight = 0;
    let prevFont = 10;
    for (const item of bucket) {
      if (line.length === 0) {
        line = item.str;
      } else {
        const gap = item.leftPt - prevRight;
        const avgFont = (prevFont + item.fontPt) / 2;
        const spaceThreshold = Math.max(1.2, avgFont * 0.18);
        const alreadySpaced = /\s$/u.test(line) || /^\s/u.test(item.str);
        if (!alreadySpaced && gap > spaceThreshold) {
          line += " ";
        }
        line += item.str;
      }
      prevRight = Math.max(prevRight, item.rightPt);
      prevFont = item.fontPt;
    }

    const normalized = ignoreWhitespace ? line.replace(/\s+/gu, " ").trim() : line.replace(/[ \t]+$/gu, "");
    if (ignoreWhitespace && !normalized) continue;
    lines.push(normalized);
  }

  return lines;
}

function diffLineArrays(leftLines: readonly string[], rightLines: readonly string[]): ToolDiffLine[] {
  if (leftLines.length === 0 && rightLines.length === 0) return [];
  if (leftLines.length === 0) return rightLines.map((text) => ({ kind: "added", text }));
  if (rightLines.length === 0) return leftLines.map((text) => ({ kind: "removed", text }));

  let prefix = 0;
  while (prefix < leftLines.length && prefix < rightLines.length && leftLines[prefix] === rightLines[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < leftLines.length - prefix &&
    suffix < rightLines.length - prefix &&
    leftLines[leftLines.length - 1 - suffix] === rightLines[rightLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const prefixDiff: ToolDiffLine[] = leftLines.slice(0, prefix).map((text) => ({ kind: "context", text }));
  const suffixDiff: ToolDiffLine[] =
    suffix > 0 ? leftLines.slice(leftLines.length - suffix).map((text) => ({ kind: "context", text })) : [];

  const leftMiddle = leftLines.slice(prefix, leftLines.length - suffix);
  const rightMiddle = rightLines.slice(prefix, rightLines.length - suffix);

  if (leftMiddle.length === 0 && rightMiddle.length === 0) {
    return [...prefixDiff, ...suffixDiff];
  }
  if (leftMiddle.length === 0) {
    return [...prefixDiff, ...rightMiddle.map((text): ToolDiffLine => ({ kind: "added", text })), ...suffixDiff];
  }
  if (rightMiddle.length === 0) {
    return [...prefixDiff, ...leftMiddle.map((text): ToolDiffLine => ({ kind: "removed", text })), ...suffixDiff];
  }

  const middleDiff = diffLines(leftMiddle.join("\n"), rightMiddle.join("\n"));
  return [...prefixDiff, ...middleDiff, ...suffixDiff];
}

function withMarker(pageNumber: number, lines: readonly string[], includePageMarkers: boolean): string[] {
  if (!includePageMarkers) return [...lines];
  return [`--- Page ${pageNumber} ---`, ...lines];
}

export function comparePdfPages(
  leftPages: readonly ExtractedPdfPage[],
  rightPages: readonly ExtractedPdfPage[],
  options: PdfCompareOptions,
): {
  readonly lines: ToolDiffLine[];
  readonly added: number;
  readonly removed: number;
  readonly unchanged: number;
  readonly leftCharCount: number;
  readonly rightCharCount: number;
} {
  const leftPerPage = leftPages.map((page) => ({
    pageNumber: page.pageNumber,
    lines: extractPageLines(page, options.ignoreWhitespace),
  }));
  const rightPerPage = rightPages.map((page) => ({
    pageNumber: page.pageNumber,
    lines: extractPageLines(page, options.ignoreWhitespace),
  }));

  const leftCharCount = leftPerPage.reduce(
    (sum, page) => sum + page.lines.reduce((lineSum, line) => lineSum + line.length, 0),
    0,
  );
  const rightCharCount = rightPerPage.reduce(
    (sum, page) => sum + page.lines.reduce((lineSum, line) => lineSum + line.length, 0),
    0,
  );

  const leftAll = leftPerPage.flatMap((page) => withMarker(page.pageNumber, page.lines, options.includePageMarkers));
  const rightAll = rightPerPage.flatMap((page) => withMarker(page.pageNumber, page.lines, options.includePageMarkers));

  // Measure trimmed middle size before deciding between full-document LCS and page-aligned LCS.
  let prefix = 0;
  while (prefix < leftAll.length && prefix < rightAll.length && leftAll[prefix] === rightAll[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < leftAll.length - prefix &&
    suffix < rightAll.length - prefix &&
    leftAll[leftAll.length - 1 - suffix] === rightAll[rightAll.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const middleCells = (leftAll.length - prefix - suffix) * (rightAll.length - prefix - suffix);

  let lines: ToolDiffLine[];
  if (middleCells <= MAX_ALIGNMENT_CELLS) {
    lines = diffLineArrays(leftAll, rightAll);
  } else {
    // Large multi-page divergence fallback: align page by page so long documents still compare cleanly.
    const maxPages = Math.max(leftPerPage.length, rightPerPage.length);
    lines = [];
    for (let index = 0; index < maxPages; index += 1) {
      const leftPage = leftPerPage[index];
      const rightPage = rightPerPage[index];
      const leftChunk = leftPage ? withMarker(leftPage.pageNumber, leftPage.lines, options.includePageMarkers) : [];
      const rightChunk = rightPage ? withMarker(rightPage.pageNumber, rightPage.lines, options.includePageMarkers) : [];
      lines.push(...diffLineArrays(leftChunk, rightChunk));
    }
  }

  let added = 0;
  let removed = 0;
  let unchanged = 0;
  for (const line of lines) {
    if (line.kind === "added") added += 1;
    else if (line.kind === "removed") removed += 1;
    else unchanged += 1;
  }

  return {
    lines,
    added,
    removed,
    unchanged,
    leftCharCount,
    rightCharCount,
  };
}

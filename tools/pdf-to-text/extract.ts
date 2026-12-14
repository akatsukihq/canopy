import type { ToolPageTextItem } from "../../lib/tool-framework/workerProtocol.ts";

export type PdfTextOutputFormat = "markdown" | "text";

export type PageTextGeometry = {
  readonly pageNumber: number;
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly items: readonly ToolPageTextItem[];
};

type VisualLine = {
  readonly text: string;
  readonly topPt: number;
  readonly bottomPt: number;
  readonly centerPt: number;
  readonly leftPt: number;
  readonly fontPt: number;
  readonly charCount: number;
};

const BULLET_PREFIX = /^[•▪◦‣●○■□–—]\s+/u;
const LIST_ITEM_PREFIX = /^(?:[-*+]\s+|\d+[.)]\s+)/u;

function weightedMedian(entries: readonly { readonly value: number; readonly weight: number }[]): number {
  if (entries.length === 0) return 11;
  const sorted = [...entries].sort((a, b) => a.value - b.value);
  const totalWeight = sorted.reduce((sum, entry) => sum + entry.weight, 0);
  if (totalWeight <= 0) return sorted[Math.floor(sorted.length / 2)].value;
  const midpoint = totalWeight / 2;
  let running = 0;
  for (const entry of sorted) {
    running += entry.weight;
    if (running >= midpoint) return entry.value;
  }
  return sorted[sorted.length - 1].value;
}

function median(values: readonly number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function buildVisualLines(page: PageTextGeometry): VisualLine[] {
  const positioned = page.items
    .filter((item) => item.str.length > 0)
    .map((item) => {
      const topPt = item.y * page.pageHeight;
      const heightPt = Math.max(4, item.height * page.pageHeight);
      const bottomPt = topPt + heightPt;
      const leftPt = item.x * page.pageWidth;
      const widthPt = Math.max(0, item.width * page.pageWidth);
      return {
        str: item.str,
        topPt,
        bottomPt,
        centerPt: topPt + heightPt / 2,
        leftPt,
        rightPt: leftPt + widthPt,
        widthPt,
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

  const lines: VisualLine[] = [];
  for (const bucket of buckets) {
    bucket.sort((a, b) => a.leftPt - b.leftPt);
    let text = "";
    let prevRight = 0;
    let prevFont = 10;

    for (const item of bucket) {
      const fragment = item.str;
      if (text.length === 0) {
        text = fragment;
      } else {
        const gap = item.leftPt - prevRight;
        const avgFont = (prevFont + item.fontPt) / 2;
        const spaceThreshold = Math.max(1.2, avgFont * 0.18);
        const alreadySpaced = /\s$/u.test(text) || /^\s/u.test(fragment);
        if (!alreadySpaced && gap > spaceThreshold) {
          text += " ";
        }
        text += fragment;
      }
      prevRight = Math.max(prevRight, item.rightPt);
      prevFont = item.fontPt;
    }

    const cleaned = text.replace(/[ \t]+/g, " ").trim();
    if (!cleaned) continue;

    const fontEntries = bucket
      .filter((entry) => entry.str.trim().length > 0)
      .map((entry) => ({ value: entry.fontPt, weight: entry.str.trim().length }));
    const topPt = Math.min(...bucket.map((entry) => entry.topPt));
    const bottomPt = Math.max(...bucket.map((entry) => entry.bottomPt));
    const leftPt = Math.min(...bucket.map((entry) => entry.leftPt));

    lines.push({
      text: cleaned,
      topPt,
      bottomPt,
      centerPt: (topPt + bottomPt) / 2,
      leftPt,
      fontPt: weightedMedian(fontEntries),
      charCount: cleaned.length,
    });
  }

  lines.sort((a, b) => a.topPt - b.topPt || a.leftPt - b.leftPt);
  return lines;
}

function inferHeadingLevel(line: VisualLine, bodyFontPt: number): 0 | 1 | 2 | 3 {
  if (bodyFontPt <= 0) return 0;
  if (line.text.length > 140) return 0;
  if (BULLET_PREFIX.test(line.text) || LIST_ITEM_PREFIX.test(line.text)) return 0;
  // Avoid turning long body sentences into headings if their font is only slightly larger.
  const endsLikeSentence = /[.!?]$/u.test(line.text) && line.text.length > 60;
  if (endsLikeSentence) return 0;

  const ratio = line.fontPt / bodyFontPt;
  if (ratio >= 1.75) return 1;
  if (ratio >= 1.38) return 2;
  if (ratio >= 1.18 && line.text.length <= 90) return 3;
  return 0;
}

function normalizeListText(line: string, format: PdfTextOutputFormat): string {
  if (format === "markdown" && BULLET_PREFIX.test(line)) {
    return line.replace(BULLET_PREFIX, "- ");
  }
  return line;
}

function isListLine(line: string): boolean {
  return BULLET_PREFIX.test(line) || LIST_ITEM_PREFIX.test(line);
}

function appendLineToParagraph(current: string, nextLine: string): string {
  if (!current) return nextLine;
  // De-hyphenate line breaks like "docu-" + "ment" when followed by a lowercase word.
  if (/[A-Za-z]-$/u.test(current) && /^[a-z]/u.test(nextLine)) {
    return `${current.slice(0, -1)}${nextLine}`;
  }
  return `${current} ${nextLine}`;
}

function formatPageBody(lines: readonly VisualLine[], bodyFontPt: number, format: PdfTextOutputFormat): string {
  if (lines.length === 0) return "";

  const positiveGaps: number[] = [];
  for (let index = 1; index < lines.length; index += 1) {
    const gap = lines[index].topPt - lines[index - 1].bottomPt;
    if (gap > -2 && gap < bodyFontPt * 4) {
      positiveGaps.push(Math.max(0, gap));
    }
  }
  const normalGap = median(positiveGaps, bodyFontPt * 0.25);
  const paragraphGapThreshold = Math.max(bodyFontPt * 0.55, normalGap * 1.55 + 2);

  const blocks: string[] = [];
  let paragraph = "";
  let listLines: string[] = [];

  const flushParagraph = () => {
    if (paragraph) {
      blocks.push(paragraph);
      paragraph = "";
    }
  };
  const flushList = () => {
    if (listLines.length > 0) {
      blocks.push(listLines.join("\n"));
      listLines = [];
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const prev = index > 0 ? lines[index - 1] : null;
    const gap = prev ? line.topPt - prev.bottomPt : 0;
    const headingLevel = format === "markdown" ? inferHeadingLevel(line, bodyFontPt) : 0;

    if (headingLevel > 0) {
      flushParagraph();
      flushList();
      const prefix = "#".repeat(headingLevel);
      blocks.push(`${prefix} ${line.text}`);
      continue;
    }

    if (isListLine(line.text)) {
      flushParagraph();
      listLines.push(normalizeListText(line.text, format));
      continue;
    }

    if (listLines.length > 0 && gap <= paragraphGapThreshold) {
      // Continuation line of the previous bullet item.
      listLines[listLines.length - 1] = appendLineToParagraph(listLines[listLines.length - 1], line.text);
      continue;
    }

    flushList();

    if (prev && gap > paragraphGapThreshold) {
      flushParagraph();
    }
    paragraph = appendLineToParagraph(paragraph, line.text);
  }

  flushParagraph();
  flushList();

  return blocks.join("\n\n");
}

export function reconstructPdfDocumentText(
  pages: readonly PageTextGeometry[],
  options: {
    readonly outputFormat: PdfTextOutputFormat;
    readonly includePageHeaders: boolean;
  },
): { readonly text: string; readonly rawTextLength: number; readonly wordCount: number } {
  const linesByPage = pages.map((page) => ({
    pageNumber: page.pageNumber,
    lines: buildVisualLines(page),
  }));

  const allFontSamples = linesByPage.flatMap(({ lines }) =>
    lines.map((line) => ({ value: line.fontPt, weight: line.charCount })),
  );
  const bodyFontPt = weightedMedian(allFontSamples);

  const renderedPages: { readonly pageNumber: number; readonly body: string }[] = linesByPage.map(
    ({ pageNumber, lines }) => ({
      pageNumber,
      body: formatPageBody(lines, bodyFontPt, options.outputFormat),
    }),
  );

  const rawBodyCombined = renderedPages
    .map((entry) => entry.body)
    .filter(Boolean)
    .join("\n\n");
  const wordCount = rawBodyCombined.trim() ? rawBodyCombined.trim().split(/\s+/u).length : 0;

  if (!options.includePageHeaders) {
    return {
      text: rawBodyCombined,
      rawTextLength: rawBodyCombined.length,
      wordCount,
    };
  }

  if (options.outputFormat === "markdown") {
    const sections = renderedPages.map(({ pageNumber, body }) =>
      body ? `## Page ${pageNumber}\n\n${body}` : `## Page ${pageNumber}\n\n*(No selectable text on this page)*`,
    );
    return {
      text: sections.join("\n\n---\n\n"),
      rawTextLength: rawBodyCombined.length,
      wordCount,
    };
  }

  const sections = renderedPages.map(({ pageNumber, body }) =>
    body ? `=== Page ${pageNumber} ===\n\n${body}` : `=== Page ${pageNumber} ===`,
  );
  return {
    text: sections.join("\n\n"),
    rawTextLength: rawBodyCombined.length,
    wordCount,
  };
}

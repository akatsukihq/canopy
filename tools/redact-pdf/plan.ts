/**
 * Pure redaction domain, normalized coordinate math, text-search engine, and
 * PII auto-detection engine for `redact-pdf`.
 *
 * React-free and free of heavy PDF/rendering dependencies so it can be imported
 * from main-thread hooks, UI components, Web Workers, and plain Node ESM tests.
 */

export type PageTextSpan = {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly hasEOL: boolean;
};

export type PageTextContent = {
  readonly pageNumber: number;
  readonly items: readonly PageTextSpan[];
};

export type RedactionStyle = "solid" | "pixelate";
export type RedactionFlattenScope = "redacted" | "all";
export type PiiCategory = "email" | "phone" | "ssn" | "card" | "ip" | "iban";
export type RedactionSource = "manual" | "search" | PiiCategory;

export type RedactionBox = {
  readonly id: string;
  readonly page: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly source?: RedactionSource;
  readonly matchedText?: string;
};

export type RedactSettings = {
  readonly redactions: string;
  readonly style: string;
  readonly fillColor: string;
  readonly overlayLabel: string;
  readonly dpi: string;
  readonly flattenScope: string;
  readonly stripMetadata: boolean;
};

export const MAX_REDACTION_BOXES = 2000;
export const MIN_BOX_SIZE = 0.004;
export const PII_CATEGORIES: readonly PiiCategory[] = ["email", "phone", "ssn", "card", "ip", "iban"];

const COORD_PRECISION = 100_000;
const MAX_MATCHED_TEXT_LENGTH = 64;
const REPEAT_TOLERANCE = 0.005;
const MERGE_TOLERANCE = 0.006;
const MERGE_IOU_THRESHOLD = 0.85;
const MATCH_PAD_X = 0.0045;
const MATCH_PAD_Y = 0.002;

const VALID_SOURCES: ReadonlySet<string> = new Set<RedactionSource>(["manual", "search", ...PII_CATEGORIES]);
const VALID_PII_CATEGORIES: ReadonlySet<string> = new Set<PiiCategory>(PII_CATEGORIES);
const PII_PRIORITY: readonly PiiCategory[] = ["card", "iban", "ssn", "email", "ip", "phone"];

function isRedactionSource(value: unknown): value is RedactionSource {
  return typeof value === "string" && VALID_SOURCES.has(value);
}

function isPiiCategory(value: unknown): value is PiiCategory {
  return typeof value === "string" && VALID_PII_CATEGORIES.has(value);
}

function roundCoord(value: number): number {
  const rounded = Math.round(value * COORD_PRECISION) / COORD_PRECISION;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Clamps normalized box coordinates into `[0, 1]` respecting `MIN_BOX_SIZE`
 * and rounds to 5 decimal places for compact, deterministic serialization.
 */
export function clampBox(box: RedactionBox): RedactionBox {
  const rawX = Number.isFinite(box.x) ? box.x : 0;
  const rawY = Number.isFinite(box.y) ? box.y : 0;
  const rawWidth = Number.isFinite(box.width) ? box.width : MIN_BOX_SIZE;
  const rawHeight = Number.isFinite(box.height) ? box.height : MIN_BOX_SIZE;

  const x = roundCoord(Math.min(Math.max(rawX, 0), 1 - MIN_BOX_SIZE));
  const y = roundCoord(Math.min(Math.max(rawY, 0), 1 - MIN_BOX_SIZE));
  const maxWidth = roundCoord(1 - x);
  const maxHeight = roundCoord(1 - y);
  const width = roundCoord(Math.min(Math.max(rawWidth, MIN_BOX_SIZE), maxWidth));
  const height = roundCoord(Math.min(Math.max(rawHeight, MIN_BOX_SIZE), maxHeight));

  const clamped: {
    id: string;
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
    source?: RedactionSource;
    matchedText?: string;
  } = {
    id: box.id,
    page: box.page,
    x,
    y,
    width,
    height,
  };
  if (box.source !== undefined) clamped.source = box.source;
  if (box.matchedText !== undefined) clamped.matchedText = box.matchedText;
  return clamped;
}

/**
 * Parses a JSON string or raw array into validated, clamped `RedactionBox[]`.
 * Never throws on malformed JSON or invalid entries.
 */
export function parseRedactions(raw: unknown): RedactionBox[] {
  let list: unknown;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      list = JSON.parse(trimmed);
    } catch {
      return [];
    }
  } else if (Array.isArray(raw)) {
    list = raw;
  } else {
    return [];
  }

  if (!Array.isArray(list)) return [];

  const boxes: RedactionBox[] = [];
  for (let index = 0; index < list.length && boxes.length < MAX_REDACTION_BOXES; index += 1) {
    const entry: unknown = list[index];
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;

    const page = record.page;
    const x = record.x;
    const y = record.y;
    const width = record.width;
    const height = record.height;

    if (typeof page !== "number" || !Number.isInteger(page) || page < 1) continue;
    if (
      typeof x !== "number" ||
      !Number.isFinite(x) ||
      typeof y !== "number" ||
      !Number.isFinite(y) ||
      typeof width !== "number" ||
      !Number.isFinite(width) ||
      typeof height !== "number" ||
      !Number.isFinite(height)
    ) {
      continue;
    }
    if (width <= 0 || height <= 0) continue;

    const rawId = typeof record.id === "string" ? record.id.trim() : "";
    const provisional = clampBox({
      id: rawId || "pending",
      page,
      x,
      y,
      width,
      height,
      ...(isRedactionSource(record.source) ? { source: record.source } : {}),
      ...(typeof record.matchedText === "string" && record.matchedText.length > 0
        ? { matchedText: record.matchedText.slice(0, MAX_MATCHED_TEXT_LENGTH) }
        : {}),
    });

    const id =
      rawId ||
      `box-${provisional.page}-${index}-${Math.round(provisional.x * COORD_PRECISION)}-${Math.round(provisional.y * COORD_PRECISION)}`;

    boxes.push({ ...provisional, id });
  }

  return boxes;
}

/** Serializes normalized boxes as compact JSON. */
export function serializeRedactions(boxes: readonly RedactionBox[]): string {
  return JSON.stringify(parseRedactions(boxes));
}

export function normalizeStyle(value: unknown): RedactionStyle {
  return typeof value === "string" && value.trim().toLowerCase() === "pixelate" ? "pixelate" : "solid";
}

export function normalizeFlattenScope(value: unknown): RedactionFlattenScope {
  return typeof value === "string" && value.trim().toLowerCase() === "all" ? "all" : "redacted";
}

export function normalizeDpi(value: unknown): 150 | 200 | 300 {
  const numeric =
    typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value.trim()) : NaN;
  if (numeric === 150) return 150;
  if (numeric === 300) return 300;
  return 200;
}

export function normalizeFillColor(value: unknown): string {
  if (typeof value !== "string") return "#000000";
  const trimmed = value.trim();
  const shortHex = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (shortHex) {
    const [r, g, b] = shortHex[1].toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const longHex = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (longHex) {
    return `#${longHex[1].toLowerCase()}`;
  }
  return "#000000";
}

export function redactSummary(
  boxes: readonly RedactionBox[],
  pageCount: number,
): {
  readonly boxCount: number;
  readonly affectedPages: readonly number[];
  readonly untouchedPages: number;
} {
  const safePageCount = Number.isFinite(pageCount) ? Math.max(0, Math.floor(pageCount)) : 0;
  const pageSet = new Set<number>();
  for (const box of boxes) {
    if (Number.isInteger(box.page) && box.page >= 1 && box.page <= safePageCount) {
      pageSet.add(box.page);
    }
  }
  const affectedPages = [...pageSet].sort((a, b) => a - b);
  return {
    boxCount: boxes.length,
    affectedPages,
    untouchedPages: Math.max(0, safePageCount - affectedPages.length),
  };
}

function isNearIdentical(a: RedactionBox, b: RedactionBox, tolerance: number): boolean {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  );
}

function boxIoU(a: RedactionBox, b: RedactionBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;
  const unionArea = a.width * a.height + b.width * b.height - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

function allocateUniqueId(baseId: string, usedIds: Set<string>): string {
  if (!usedIds.has(baseId)) {
    usedIds.add(baseId);
    return baseId;
  }
  let suffix = 2;
  while (usedIds.has(`${baseId}-${suffix}`)) {
    suffix += 1;
  }
  const candidate = `${baseId}-${suffix}`;
  usedIds.add(candidate);
  return candidate;
}

/**
 * Clones `box` onto every page `1..pageCount` that does not already contain a
 * near-identical box (within `0.005` on x, y, width, height).
 */
export function repeatBoxAcrossPages(
  box: RedactionBox,
  pageCount: number,
  existing: readonly RedactionBox[],
): RedactionBox[] {
  const safePageCount = Number.isFinite(pageCount) ? Math.max(0, Math.floor(pageCount)) : 0;
  const base = clampBox(box);
  const result: RedactionBox[] = existing.slice(0, MAX_REDACTION_BOXES);
  const usedIds = new Set(result.map((entry) => entry.id));
  const byPage = new Map<number, RedactionBox[]>();

  for (const entry of result) {
    const list = byPage.get(entry.page);
    if (list) list.push(entry);
    else byPage.set(entry.page, [entry]);
  }

  for (let page = 1; page <= safePageCount && result.length < MAX_REDACTION_BOXES; page += 1) {
    const pageBoxes = byPage.get(page) ?? [];
    if (pageBoxes.some((candidate) => isNearIdentical(candidate, base, REPEAT_TOLERANCE))) {
      continue;
    }
    const preferredId = page === base.page ? base.id : `${base.id}-p${page}`;
    const clone: RedactionBox = {
      ...base,
      id: allocateUniqueId(preferredId, usedIds),
      page,
    };
    result.push(clone);
    pageBoxes.push(clone);
    byPage.set(page, pageBoxes);
  }

  return result;
}

/**
 * Merges incoming boxes into `existing`, deduplicating boxes on the same page
 * that overlap by more than 85% IoU or sit within `0.006` on all bounds.
 */
export function mergeUniqueRedactions(
  existing: readonly RedactionBox[],
  incoming: readonly RedactionBox[],
): { readonly next: RedactionBox[]; readonly added: number } {
  const next: RedactionBox[] = existing.slice(0, MAX_REDACTION_BOXES);
  const usedIds = new Set(next.map((entry) => entry.id));
  const byPage = new Map<number, RedactionBox[]>();

  for (const entry of next) {
    const list = byPage.get(entry.page);
    if (list) list.push(entry);
    else byPage.set(entry.page, [entry]);
  }

  let added = 0;
  for (const rawBox of incoming) {
    if (next.length >= MAX_REDACTION_BOXES) break;
    if (!Number.isInteger(rawBox.page) || rawBox.page < 1) continue;
    const candidate = clampBox(rawBox);
    const pageBoxes = byPage.get(candidate.page) ?? [];
    const duplicate = pageBoxes.some(
      (existingBox) =>
        isNearIdentical(existingBox, candidate, MERGE_TOLERANCE) ||
        boxIoU(existingBox, candidate) > MERGE_IOU_THRESHOLD,
    );
    if (duplicate) continue;

    const uniqueBox: RedactionBox = {
      ...candidate,
      id: allocateUniqueId(candidate.id, usedIds),
    };
    next.push(uniqueBox);
    pageBoxes.push(uniqueBox);
    byPage.set(uniqueBox.page, pageBoxes);
    added += 1;
  }

  return { next, added };
}

function maskGenericText(cleaned: string): string {
  const capped = cleaned.length > 24 ? cleaned.slice(0, 24) : cleaned;
  if (capped.length <= 6) return capped;
  const keep = capped.length >= 12 ? 3 : 2;
  return `${capped.slice(0, keep)}•••${capped.slice(-keep)}`;
}

/**
 * Masks sensitive matched text for safe display in the review sidebar.
 */
export function maskPreviewText(text: string, source?: RedactionSource): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";

  if (source === "email") {
    const atIndex = cleaned.indexOf("@");
    if (atIndex > 0 && atIndex < cleaned.length - 1) {
      return `${cleaned[0]}***@${cleaned.slice(atIndex + 1)}`;
    }
    return maskGenericText(cleaned);
  }

  if (source === "card") {
    const digits = cleaned.replace(/\D/g, "");
    if (digits.length >= 8) {
      return `${digits.slice(0, 4)} •••• ${digits.slice(-4)}`;
    }
    return maskGenericText(cleaned);
  }

  if (source === "ssn") {
    const digits = cleaned.replace(/\D/g, "");
    if (digits.length >= 4) {
      return `•••-••-${digits.slice(-4)}`;
    }
    return maskGenericText(cleaned);
  }

  if (source === "phone") {
    const digits = cleaned.replace(/\D/g, "");
    if (digits.length >= 4) {
      const maskCount = Math.max(0, digits.length - 4);
      let maskedDigits = 0;
      let output = "";
      for (let i = 0; i < cleaned.length; i += 1) {
        const ch = cleaned[i];
        if (ch >= "0" && ch <= "9") {
          if (maskedDigits < maskCount) {
            output += "•";
            maskedDigits += 1;
          } else {
            output += ch;
          }
        } else {
          output += ch;
        }
      }
      return output;
    }
    return maskGenericText(cleaned);
  }

  if (source === "iban") {
    const compact = cleaned.replace(/[\s-]+/g, "").toUpperCase();
    if (compact.length >= 8) {
      return `${compact.slice(0, 4)} •••• ${compact.slice(-4)}`;
    }
    return maskGenericText(cleaned);
  }

  return maskGenericText(cleaned);
}

type CharMapEntry = {
  readonly itemIndex: number;
  readonly charOffset: number;
  readonly itemLen: number;
};

type IndexedPageText = {
  readonly pageNumber: number;
  readonly items: readonly PageTextSpan[];
  readonly text: string;
  readonly charMap: readonly (CharMapEntry | null)[];
};

const LIGATURES: Readonly<Record<string, string>> = {
  "\ufb00": "ff",
  "\ufb01": "fi",
  "\ufb02": "fl",
  "\ufb03": "ffi",
  "\ufb04": "ffl",
  "\u00a0": " ",
};

function indexPageText(page: PageTextContent): IndexedPageText {
  const parts: string[] = [];
  const charMap: (CharMapEntry | null)[] = [];
  let prev: PageTextSpan | null = null;
  let pendingEOL = false;

  for (let itemIndex = 0; itemIndex < page.items.length; itemIndex += 1) {
    const item = page.items[itemIndex];
    if (item.str.length === 0) {
      if (item.hasEOL) pendingEOL = true;
      continue;
    }

    if (prev !== null) {
      const lineDelta = Math.abs(item.y - prev.y);
      const lineThreshold = Math.max(prev.height, item.height) * 0.65;
      if (pendingEOL || prev.hasEOL || (lineThreshold > 0 && lineDelta > lineThreshold)) {
        parts.push("\n");
        charMap.push(null);
      } else if (!/\s$/.test(prev.str) && !/^\s/.test(item.str)) {
        const gap = item.x - (prev.x + prev.width);
        const avgCharWidth = Math.max(prev.width / prev.str.length, item.width / item.str.length);
        const joinsToken = /[.@_\-/]$/.test(prev.str) || /^[.@_\-/]/.test(item.str);
        const spaceThreshold = joinsToken ? Math.max(avgCharWidth * 0.9, 0.008) : Math.max(avgCharWidth * 0.45, 0.004);
        if (gap > spaceThreshold) {
          parts.push(" ");
          charMap.push(null);
        }
      }
    }

    const itemLen = item.str.length;
    for (let charOffset = 0; charOffset < itemLen; charOffset += 1) {
      const ch = item.str[charOffset]!;
      const expanded = LIGATURES[ch];
      if (expanded) {
        parts.push(expanded);
        for (let k = 0; k < expanded.length; k += 1) {
          charMap.push({ itemIndex, charOffset, itemLen });
        }
      } else {
        parts.push(ch);
        charMap.push({ itemIndex, charOffset, itemLen });
      }
    }

    prev = item;
    pendingEOL = item.hasEOL;
  }

  return {
    pageNumber: page.pageNumber,
    items: page.items,
    text: parts.join(""),
    charMap,
  };
}

type MutableRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

function charAdvanceWeight(ch: string): number {
  if (ch === " ") return 0.34;
  if ("ilI1.,:;|!'`".includes(ch)) return 0.34;
  if ('fjrt()[]{}/-\\"'.includes(ch)) return 0.48;
  if ("mwMW@%".includes(ch)) return 1.15;
  if (ch >= "A" && ch <= "Z") return 0.95;
  if (ch >= "0" && ch <= "9") return 0.72;
  if (ch >= "a" && ch <= "z") return 0.68;
  return 0.75;
}

function weightedSubSpan(
  str: string,
  minOffset: number,
  maxOffset: number,
): { startRatio: number; widthRatio: number } {
  let total = 0;
  let before = 0;
  let inside = 0;
  for (let i = 0; i < str.length; i += 1) {
    const w = charAdvanceWeight(str[i]!);
    if (i < minOffset) before += w;
    else if (i <= maxOffset) inside += w;
    total += w;
  }
  if (total <= 0) {
    return {
      startRatio: minOffset / str.length,
      widthRatio: (maxOffset - minOffset + 1) / str.length,
    };
  }
  return {
    startRatio: before / total,
    widthRatio: inside / total,
  };
}

function boxesForMatchRange(
  indexed: IndexedPageText,
  matchStart: number,
  matchEnd: number,
  source: RedactionSource,
  matchedText: string,
  idPrefix: string,
): RedactionBox[] {
  const touched: Array<{ itemIndex: number; minOffset: number; maxOffset: number }> = [];
  let current: { itemIndex: number; minOffset: number; maxOffset: number } | null = null;

  for (let idx = matchStart; idx < matchEnd; idx += 1) {
    const mapping = indexed.charMap[idx];
    if (!mapping) continue;
    if (current && current.itemIndex === mapping.itemIndex) {
      if (mapping.charOffset < current.minOffset) current.minOffset = mapping.charOffset;
      if (mapping.charOffset > current.maxOffset) current.maxOffset = mapping.charOffset;
    } else {
      current = {
        itemIndex: mapping.itemIndex,
        minOffset: mapping.charOffset,
        maxOffset: mapping.charOffset,
      };
      touched.push(current);
    }
  }

  if (touched.length === 0) return [];

  const subRects: MutableRect[] = [];
  for (const span of touched) {
    const item = indexed.items[span.itemIndex];
    const len = item.str.length;
    if (len <= 0) continue;
    const { startRatio, widthRatio } = weightedSubSpan(item.str, span.minOffset, span.maxOffset);
    const subX = item.x + startRatio * item.width;
    const subW = widthRatio * item.width;
    subRects.push({
      x: subX,
      y: item.y,
      width: Math.max(0, subW),
      height: Math.max(0, item.height),
    });
  }

  if (subRects.length === 0) return [];

  const mergedLines: MutableRect[] = [];
  for (const rect of subRects) {
    const last = mergedLines[mergedLines.length - 1];
    if (last && Math.abs(rect.y - last.y) <= Math.max(rect.height, last.height) * 0.5) {
      const minX = Math.min(last.x, rect.x);
      const minY = Math.min(last.y, rect.y);
      const maxX = Math.max(last.x + last.width, rect.x + rect.width);
      const maxY = Math.max(last.y + last.height, rect.y + rect.height);
      last.x = minX;
      last.y = minY;
      last.width = maxX - minX;
      last.height = maxY - minY;
    } else {
      mergedLines.push({ ...rect });
    }
  }

  const preview = maskPreviewText(matchedText, source);
  return mergedLines.map((rect, lineIndex) => {
    const x1 = Math.max(0, rect.x - MATCH_PAD_X);
    const y1 = Math.max(0, rect.y - MATCH_PAD_Y);
    const x2 = Math.min(1, rect.x + rect.width + MATCH_PAD_X);
    const y2 = Math.min(1, rect.y + rect.height + MATCH_PAD_Y);
    return clampBox({
      id: `${idPrefix}-${lineIndex}`,
      page: indexed.pageNumber,
      x: x1,
      y: y1,
      width: x2 - x1,
      height: y2 - y1,
      source,
      ...(preview ? { matchedText: preview } : {}),
    });
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Finds all text matches across extracted PDF pages and returns line-merged,
 * proportionally interpolated redaction boxes.
 */
export function findTextMatches(
  pages: readonly PageTextContent[],
  query: string,
  options?: {
    readonly caseSensitive?: boolean;
    readonly regex?: boolean;
    readonly wholeWord?: boolean;
  },
): {
  readonly boxes: RedactionBox[];
  readonly matchCount: number;
  readonly error?: string;
} {
  if (!query || query.trim().length === 0) {
    return { boxes: [], matchCount: 0 };
  }

  const flags = options?.caseSensitive ? "g" : "gi";
  let compiled: RegExp;
  try {
    if (options?.regex) {
      // Validate raw user pattern first so invalid syntax is reported directly.
      new RegExp(query, flags);
      const pattern = options.wholeWord ? `(?<!\\w)(?:${query})(?!\\w)` : query;
      compiled = new RegExp(pattern, flags);
    } else {
      const escaped = escapeRegExp(query);
      const pattern = options?.wholeWord ? `(?<!\\w)(?:${escaped})(?!\\w)` : escaped;
      compiled = new RegExp(pattern, flags);
    }
  } catch {
    return { boxes: [], matchCount: 0, error: "Invalid regular expression." };
  }

  const boxes: RedactionBox[] = [];
  let matchCount = 0;

  for (const page of pages) {
    if (boxes.length >= MAX_REDACTION_BOXES) break;
    if (!Number.isInteger(page.pageNumber) || page.pageNumber < 1 || page.items.length === 0) continue;

    const indexed = indexPageText(page);
    if (!indexed.text) continue;

    compiled.lastIndex = 0;
    let pageMatchIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = compiled.exec(indexed.text)) !== null) {
      if (match[0].length === 0) {
        if (compiled.lastIndex >= indexed.text.length) break;
        compiled.lastIndex += 1;
        continue;
      }

      const start = match.index;
      const end = start + match[0].length;
      const matchBoxes = boxesForMatchRange(
        indexed,
        start,
        end,
        "search",
        match[0],
        `search-p${page.pageNumber}-${pageMatchIndex}`,
      );
      if (matchBoxes.length === 0) continue;

      matchCount += 1;
      pageMatchIndex += 1;

      for (const box of matchBoxes) {
        if (boxes.length >= MAX_REDACTION_BOXES) break;
        boxes.push(box);
      }
      if (boxes.length >= MAX_REDACTION_BOXES) break;
    }
  }

  return { boxes, matchCount };
}

function passesLuhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  if (/^(\d)\1+$/.test(digits)) return false;

  let sum = 0;
  let doubleNext = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = digits.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return false;
    if (doubleNext) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

function passesIbanMod97(raw: string): boolean {
  const compact = raw.replace(/[\s-]+/g, "").toUpperCase();
  if (compact.length < 15 || compact.length > 34) return false;
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(compact)) return false;

  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i += 1) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      remainder = (remainder * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      remainder = (remainder * 100 + (code - 55)) % 97;
    } else {
      return false;
    }
  }
  return remainder === 1;
}

function createPiiRegex(category: PiiCategory): RegExp {
  switch (category) {
    case "email":
      return /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
    case "ssn":
      return /\b(?!000|666|9\d{2})\d{3}[- ](?!00)\d{2}[- ](?!0000)\d{4}\b/g;
    case "card":
      return /\b\d(?:[ -]?\d){12,18}\b/g;
    case "phone":
      return /(?<!\d)(?:(?:\+|00)\d{1,3}[ .-]?)?(?:\(\d{2,4}\)[ .-]?|\d{2,4}[ .-])\d{3,4}[ .-]\d{3,4}\b/g;
    case "ip":
      return /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g;
    case "iban":
      return /\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]){11,30}\b/g;
  }
}

function isValidPiiMatch(category: PiiCategory, raw: string, text: string, start: number, end: number): boolean {
  switch (category) {
    case "email":
      return !raw.includes("..");
    case "ssn":
      return true;
    case "card": {
      if (/^\d{4}[- ]\d{2}[- ]\d{2}\s+\d{4}[- ]\d{2}[- ]\d{2}$/.test(raw)) return false;
      const digits = raw.replace(/\D/g, "");
      return passesLuhn(digits);
    }
    case "iban":
      return passesIbanMod97(raw);
    case "ip": {
      const precededByDotDigit = start >= 2 && text[start - 1] === "." && /\d/.test(text[start - 2]);
      const followedByDotDigit = end + 1 < text.length && text[end] === "." && /\d/.test(text[end + 1]);
      return !precededByDotDigit && !followedByDotDigit;
    }
    case "phone": {
      if (/^\d{4}[-./]\d{2}[-./]\d{2}/.test(raw)) return false;
      const digits = raw.replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 15) return false;
      if (/^(\d)\1+$/.test(digits)) return false;

      const hasExplicitPrefix = raw.startsWith("+") || raw.startsWith("(");
      if (!hasExplicitPrefix) {
        const precededByDigitGroup = start >= 2 && /[ .-]/.test(text[start - 1]) && /\d/.test(text[start - 2]);
        if (precededByDigitGroup) return false;

        const hasPunctuationSep = /[-.]/.test(raw);
        if (hasPunctuationSep) {
          if (end + 1 < text.length && /[-.]/.test(text[end]) && /\d/.test(text[end + 1])) return false;
        } else if (/^ \d{2,}/.test(text.slice(end))) {
          return false;
        }
      }
      return true;
    }
  }
}

/**
 * Automatically detects PII across extracted PDF pages using checksum-verified
 * patterns and priority-ordered deduplication (`card` > `iban` > `ssn` > `email` > `ip` > `phone`).
 */
export function detectPiiMatches(
  pages: readonly PageTextContent[],
  categories: readonly PiiCategory[],
): {
  readonly boxes: RedactionBox[];
  readonly counts: Record<PiiCategory, number>;
} {
  const counts: Record<PiiCategory, number> = {
    email: 0,
    phone: 0,
    ssn: 0,
    card: 0,
    ip: 0,
    iban: 0,
  };

  const active = new Set<PiiCategory>();
  for (const category of categories) {
    if (isPiiCategory(category)) active.add(category);
  }
  if (active.size === 0) {
    return { boxes: [], counts };
  }

  const boxes: RedactionBox[] = [];

  for (const page of pages) {
    if (boxes.length >= MAX_REDACTION_BOXES) break;
    if (!Number.isInteger(page.pageNumber) || page.pageNumber < 1 || page.items.length === 0) continue;

    const indexed = indexPageText(page);
    if (!indexed.text) continue;

    const claimedRanges: Array<{ readonly start: number; readonly end: number }> = [];

    for (const category of PII_PRIORITY) {
      if (!active.has(category)) continue;
      if (boxes.length >= MAX_REDACTION_BOXES) break;

      const regex = createPiiRegex(category);
      let categoryMatchIndex = 0;
      let match: RegExpExecArray | null;

      while ((match = regex.exec(indexed.text)) !== null) {
        if (match[0].length === 0) {
          if (regex.lastIndex >= indexed.text.length) break;
          regex.lastIndex += 1;
          continue;
        }

        const start = match.index;
        const end = start + match[0].length;
        if (!isValidPiiMatch(category, match[0], indexed.text, start, end)) continue;

        const overlaps = claimedRanges.some((range) => start < range.end && end > range.start);
        if (overlaps) continue;

        const matchBoxes = boxesForMatchRange(
          indexed,
          start,
          end,
          category,
          match[0],
          `pii-${category}-p${page.pageNumber}-${categoryMatchIndex}`,
        );
        if (matchBoxes.length === 0) continue;

        claimedRanges.push({ start, end });
        counts[category] += 1;
        categoryMatchIndex += 1;

        for (const box of matchBoxes) {
          if (boxes.length >= MAX_REDACTION_BOXES) break;
          boxes.push(box);
        }
        if (boxes.length >= MAX_REDACTION_BOXES) break;
      }
    }
  }

  return { boxes, counts };
}

import type { ToolPageTextItem } from "../../lib/tool-framework/workerProtocol.ts";

export type StudioMode = "forms" | "annotate" | "tables";

export type FormFieldKind = "text" | "checkbox" | "radio" | "dropdown" | "optionList";

export type FormFieldWidget = {
  /** Zero-based page index in the PDF document. */
  readonly pageIndex: number;
  /** Normalized top-left X coordinate in [0, 1]. */
  readonly x: number;
  /** Normalized top-left Y coordinate in [0, 1]. */
  readonly y: number;
  /** Normalized width in (0, 1]. */
  readonly width: number;
  /** Normalized height in (0, 1]. */
  readonly height: number;
  /** Option name for individual radio-group widgets. */
  readonly optionValue?: string;
};

export type DetectedFormField = {
  readonly name: string;
  readonly label: string;
  readonly kind: FormFieldKind;
  readonly readOnly: boolean;
  readonly required: boolean;
  readonly multiline?: boolean;
  readonly multiselect?: boolean;
  readonly options?: readonly string[];
  readonly value: string | boolean | readonly string[];
  readonly widgets: readonly FormFieldWidget[];
};

export type FormFieldValue = string | boolean | readonly string[];
export type FormValuesMap = Record<string, FormFieldValue>;

export type AnnotationKind = "highlight" | "text" | "note" | "arrow" | "rect" | "ink" | "checkmark";

export type NormalizedPoint = {
  readonly x: number;
  readonly y: number;
};

export type PdfAnnotation = {
  readonly id: string;
  readonly kind: AnnotationKind;
  /** Zero-based page index. */
  readonly pageIndex: number;
  /** Normalized top-left X coordinate in [0, 1]. */
  readonly x: number;
  /** Normalized top-left Y coordinate in [0, 1]. */
  readonly y: number;
  /** Normalized width in (0, 1]. */
  readonly width: number;
  /** Normalized height in (0, 1]. */
  readonly height: number;
  /** Six-digit hex color. */
  readonly color: string;
  /** Opacity in (0, 1]. */
  readonly opacity?: number;
  /** Stroke thickness in PDF points. */
  readonly strokeWidth?: number;
  /** Font size in PDF points for text/note annotations. */
  readonly fontSize?: number;
  /** Text content for text and note annotations. */
  readonly text?: string;
  /** Optional heading for sticky note annotations. */
  readonly title?: string;
  /** Start point for arrow annotations (normalized page coordinates). */
  readonly start?: NormalizedPoint;
  /** End point for arrow annotations (normalized page coordinates). */
  readonly end?: NormalizedPoint;
  /** Freehand stroke points (normalized page coordinates). */
  readonly points?: readonly NormalizedPoint[];
};

export type PdfEditorSettings = {
  readonly formValuesJson: string;
  readonly annotationsJson: string;
  readonly flattenForms: boolean;
};

export type PdfCropBox = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type NormalizedRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type PdfRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type TableRegion = NormalizedRect;

export type TableHorizontalRule = {
  /** Normalized Y coordinate of the horizontal ruling line in [0, 1]. */
  readonly y: number;
  /** Normalized left X coordinate in [0, 1]. */
  readonly x1: number;
  /** Normalized right X coordinate in [0, 1]. */
  readonly x2: number;
};

export type TableExtractionOptions = {
  /** Normalized vertical clustering threshold in [0.002, 0.04]. */
  readonly rowTolerance?: number;
  /** Normalized horizontal column-gap threshold in [0.004, 0.08]. */
  readonly colTolerance?: number;
  /** Whether the first extracted row is a header row that should not absorb data rows (defaults to true). */
  readonly firstRowIsHeader?: boolean;
  /**
   * Optional normalized horizontal ruling lines / row borders detected on the page.
   * When present inside the table region, rules act as authoritative row boundaries.
   */
  readonly horizontalLines?: readonly TableHorizontalRule[];
};

export type ExtractedTable = {
  readonly rows: string[][];
  readonly region: TableRegion;
  readonly itemCount: number;
};

export const MIN_ANNOTATION_SIZE = 0.015;
export const DEFAULT_HIGHLIGHT_COLOR = "#fde047";
export const DEFAULT_INK_COLOR = "#1d4ed8";
export const DEFAULT_NOTE_COLOR = "#fef08a";
export const DEFAULT_ROW_TOLERANCE = 0.009;
export const DEFAULT_COL_TOLERANCE = 0.022;

export const HIGHLIGHT_SWATCHES = [
  { value: "#fde047", label: "Yellow" },
  { value: "#86efac", label: "Green" },
  { value: "#f9a8d4", label: "Pink" },
  { value: "#93c5fd", label: "Blue" },
] as const;

export const INK_SWATCHES = [
  { value: "#111827", label: "Charcoal" },
  { value: "#1d4ed8", label: "Royal Blue" },
  { value: "#dc2626", label: "Crimson" },
  { value: "#15803d", label: "Emerald" },
  { value: "#d97706", label: "Amber" },
] as const;

const HEX6 = /^#([0-9a-f]{6})$/i;
const HEX3 = /^#([0-9a-f]{3})$/i;
const VALID_ANNOTATION_KINDS = new Set<AnnotationKind>([
  "highlight",
  "text",
  "note",
  "arrow",
  "rect",
  "ink",
  "checkmark",
]);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round5(value: number): number {
  return Number(value.toFixed(5));
}

export function normalizeHexColor(value: unknown, fallback = DEFAULT_INK_COLOR): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (HEX6.test(trimmed)) return trimmed.toLowerCase();
  const short = HEX3.exec(trimmed);
  if (short) {
    const [r, g, b] = short[1]!;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

export function hexToRgbUnit(hex: string): { readonly r: number; readonly g: number; readonly b: number } {
  const normalized = normalizeHexColor(hex);
  const r = Number.parseInt(normalized.slice(1, 3), 16) / 255;
  const g = Number.parseInt(normalized.slice(3, 5), 16) / 255;
  const b = Number.parseInt(normalized.slice(5, 7), 16) / 255;
  return { r, g, b };
}

export function normalizeRotation(degrees: number): 0 | 90 | 180 | 270 {
  const normalized = ((Math.round(degrees) % 360) + 360) % 360;
  if (normalized === 90 || normalized === 180 || normalized === 270) return normalized;
  return 0;
}

/**
 * Converts a normalized viewport point (origin top-left, [0, 1] in displayed
 * upright page space) into PDF page coordinates (origin bottom-left of media
 * space, respecting CropBox offset and clockwise page rotation).
 */
export function viewportPointToPdfPoint(
  point: NormalizedPoint,
  crop: PdfCropBox,
  rotationDegrees = 0,
): { readonly x: number; readonly y: number } {
  const vx = clamp(point.x, 0, 1);
  const vy = clamp(point.y, 0, 1);
  const rot = normalizeRotation(rotationDegrees);
  const w = crop.width;
  const h = crop.height;

  // Unrotated normalized coordinates inside cropBox (origin bottom-left):
  let ux: number;
  let uy: number;
  if (rot === 90) {
    ux = vy;
    uy = vx;
  } else if (rot === 180) {
    ux = 1 - vx;
    uy = vy;
  } else if (rot === 270) {
    ux = 1 - vy;
    uy = 1 - vx;
  } else {
    ux = vx;
    uy = 1 - vy;
  }

  return {
    x: crop.x + ux * w,
    y: crop.y + uy * h,
  };
}

/**
 * Converts a PDF page coordinate point into normalized top-left upright
 * viewport coordinates in [0, 1].
 */
export function pdfPointToViewportPoint(
  point: { readonly x: number; readonly y: number },
  crop: PdfCropBox,
  rotationDegrees = 0,
): NormalizedPoint {
  const w = Math.max(1e-6, crop.width);
  const h = Math.max(1e-6, crop.height);
  const ux = (point.x - crop.x) / w;
  const uy = (point.y - crop.y) / h;
  const rot = normalizeRotation(rotationDegrees);

  let vx: number;
  let vy: number;
  if (rot === 90) {
    vx = uy;
    vy = ux;
  } else if (rot === 180) {
    vx = 1 - ux;
    vy = uy;
  } else if (rot === 270) {
    vx = 1 - uy;
    vy = 1 - ux;
  } else {
    vx = ux;
    vy = 1 - uy;
  }

  return {
    x: round5(clamp(vx, 0, 1)),
    y: round5(clamp(vy, 0, 1)),
  };
}

/**
 * Converts a normalized upright viewport rectangle into a PDF page-space
 * rectangle (bottom-left origin, respecting CropBox and page rotation).
 */
export function viewportRectToPdfRect(rect: NormalizedRect, crop: PdfCropBox, rotationDegrees = 0): PdfRect {
  const p1 = viewportPointToPdfPoint({ x: rect.x, y: rect.y }, crop, rotationDegrees);
  const p2 = viewportPointToPdfPoint({ x: rect.x + rect.width, y: rect.y + rect.height }, crop, rotationDegrees);
  const minX = Math.min(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const maxX = Math.max(p1.x, p2.x);
  const maxY = Math.max(p1.y, p2.y);
  return {
    x: minX,
    y: minY,
    width: Math.max(0.5, maxX - minX),
    height: Math.max(0.5, maxY - minY),
  };
}

/**
 * Converts a PDF page-space rectangle into a normalized upright viewport
 * rectangle (top-left origin in [0, 1]).
 */
export function pdfRectToViewportRect(rect: PdfRect, crop: PdfCropBox, rotationDegrees = 0): NormalizedRect {
  const p1 = pdfPointToViewportPoint({ x: rect.x, y: rect.y }, crop, rotationDegrees);
  const p2 = pdfPointToViewportPoint({ x: rect.x + rect.width, y: rect.y + rect.height }, crop, rotationDegrees);
  const minX = Math.min(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const maxX = Math.max(p1.x, p2.x);
  const maxY = Math.max(p1.y, p2.y);
  return {
    x: round5(clamp(minX, 0, 1)),
    y: round5(clamp(minY, 0, 1)),
    width: round5(clamp(maxX - minX, 0.005, 1 - minX)),
    height: round5(clamp(maxY - minY, 0.005, 1 - minY)),
  };
}

export function clampAnnotation(annotation: PdfAnnotation): PdfAnnotation {
  const pageIndex = Number.isInteger(annotation.pageIndex) && annotation.pageIndex >= 0 ? annotation.pageIndex : 0;
  const fallbackColor =
    annotation.kind === "highlight"
      ? DEFAULT_HIGHLIGHT_COLOR
      : annotation.kind === "note"
        ? DEFAULT_NOTE_COLOR
        : DEFAULT_INK_COLOR;
  const color = normalizeHexColor(annotation.color, fallbackColor);
  const opacity =
    typeof annotation.opacity === "number" && Number.isFinite(annotation.opacity)
      ? Number(clamp(annotation.opacity, 0.1, 1).toFixed(2))
      : annotation.kind === "highlight"
        ? 0.38
        : 1;
  const strokeWidth =
    typeof annotation.strokeWidth === "number" && Number.isFinite(annotation.strokeWidth)
      ? Number(clamp(annotation.strokeWidth, 1, 12).toFixed(1))
      : 2;
  const fontSize =
    typeof annotation.fontSize === "number" && Number.isFinite(annotation.fontSize)
      ? Math.round(clamp(annotation.fontSize, 8, 48))
      : 13;

  if (annotation.kind === "arrow" && annotation.start && annotation.end) {
    const start = {
      x: round5(clamp(annotation.start.x, 0, 1)),
      y: round5(clamp(annotation.start.y, 0, 1)),
    };
    const end = {
      x: round5(clamp(annotation.end.x, 0, 1)),
      y: round5(clamp(annotation.end.y, 0, 1)),
    };
    const minX = Math.min(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    const width = Math.max(MIN_ANNOTATION_SIZE, Math.abs(end.x - start.x));
    const height = Math.max(MIN_ANNOTATION_SIZE, Math.abs(end.y - start.y));
    return {
      ...annotation,
      pageIndex,
      x: round5(clamp(minX, 0, Math.max(0, 1 - width))),
      y: round5(clamp(minY, 0, Math.max(0, 1 - height))),
      width: round5(Math.min(1, width)),
      height: round5(Math.min(1, height)),
      color,
      opacity,
      strokeWidth,
      start,
      end,
    };
  }

  if (annotation.kind === "ink" && annotation.points && annotation.points.length >= 2) {
    const pts = annotation.points.slice(0, 600).map((pt) => ({
      x: round5(clamp(pt.x, 0, 1)),
      y: round5(clamp(pt.y, 0, 1)),
    }));
    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    for (const pt of pts) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
    const width = Math.max(MIN_ANNOTATION_SIZE, maxX - minX);
    const height = Math.max(MIN_ANNOTATION_SIZE, maxY - minY);
    return {
      ...annotation,
      pageIndex,
      x: round5(clamp(minX, 0, Math.max(0, 1 - width))),
      y: round5(clamp(minY, 0, Math.max(0, 1 - height))),
      width: round5(Math.min(1, width)),
      height: round5(Math.min(1, height)),
      color,
      opacity,
      strokeWidth,
      points: pts,
    };
  }

  const width = clamp(Number.isFinite(annotation.width) ? annotation.width : 0.2, MIN_ANNOTATION_SIZE, 1);
  const height = clamp(Number.isFinite(annotation.height) ? annotation.height : 0.05, MIN_ANNOTATION_SIZE, 1);
  const x = clamp(Number.isFinite(annotation.x) ? annotation.x : 0.1, 0, Math.max(0, 1 - width));
  const y = clamp(Number.isFinite(annotation.y) ? annotation.y : 0.1, 0, Math.max(0, 1 - height));

  return {
    ...annotation,
    pageIndex,
    x: round5(x),
    y: round5(y),
    width: round5(width),
    height: round5(height),
    color,
    opacity,
    strokeWidth,
    fontSize,
    ...(annotation.text !== undefined ? { text: annotation.text.slice(0, 1000) } : {}),
    ...(annotation.title !== undefined ? { title: annotation.title.slice(0, 80) } : {}),
  };
}

export function parseAnnotations(raw: unknown): PdfAnnotation[] {
  let list: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      list = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];

  const parsed: PdfAnnotation[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const entry = list[index];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const kind =
      typeof item.kind === "string" && VALID_ANNOTATION_KINDS.has(item.kind as AnnotationKind)
        ? (item.kind as AnnotationKind)
        : null;
    if (!kind) continue;

    const pageIndex =
      typeof item.pageIndex === "number" && Number.isInteger(item.pageIndex) && item.pageIndex >= 0
        ? item.pageIndex
        : null;
    if (pageIndex === null) continue;

    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `ann-${index + 1}`;
    const color = normalizeHexColor(
      item.color,
      kind === "highlight" ? DEFAULT_HIGHLIGHT_COLOR : kind === "note" ? DEFAULT_NOTE_COLOR : DEFAULT_INK_COLOR,
    );
    const opacity = typeof item.opacity === "number" && Number.isFinite(item.opacity) ? item.opacity : undefined;
    const strokeWidth =
      typeof item.strokeWidth === "number" && Number.isFinite(item.strokeWidth) ? item.strokeWidth : undefined;
    const fontSize = typeof item.fontSize === "number" && Number.isFinite(item.fontSize) ? item.fontSize : undefined;

    if (kind === "arrow") {
      const s = item.start as Record<string, unknown> | undefined;
      const e = item.end as Record<string, unknown> | undefined;
      if (
        !s ||
        !e ||
        typeof s.x !== "number" ||
        typeof s.y !== "number" ||
        typeof e.x !== "number" ||
        typeof e.y !== "number"
      ) {
        continue;
      }
      parsed.push(
        clampAnnotation({
          id,
          kind,
          pageIndex,
          x: Math.min(s.x, e.x),
          y: Math.min(s.y, e.y),
          width: Math.abs(e.x - s.x),
          height: Math.abs(e.y - s.y),
          color,
          opacity,
          strokeWidth,
          start: { x: s.x, y: s.y },
          end: { x: e.x, y: e.y },
        }),
      );
      continue;
    }

    if (kind === "ink") {
      if (!Array.isArray(item.points)) continue;
      const points: NormalizedPoint[] = [];
      for (const pt of item.points) {
        if (
          pt &&
          typeof pt === "object" &&
          typeof (pt as Record<string, unknown>).x === "number" &&
          typeof (pt as Record<string, unknown>).y === "number"
        ) {
          points.push({
            x: (pt as { x: number }).x,
            y: (pt as { y: number }).y,
          });
        }
      }
      if (points.length < 2) continue;
      parsed.push(
        clampAnnotation({
          id,
          kind,
          pageIndex,
          x: 0,
          y: 0,
          width: 0.1,
          height: 0.1,
          color,
          opacity,
          strokeWidth,
          points,
        }),
      );
      continue;
    }

    const x = typeof item.x === "number" && Number.isFinite(item.x) ? item.x : null;
    const y = typeof item.y === "number" && Number.isFinite(item.y) ? item.y : null;
    const width = typeof item.width === "number" && Number.isFinite(item.width) ? item.width : null;
    const height = typeof item.height === "number" && Number.isFinite(item.height) ? item.height : null;
    if (x === null || y === null || width === null || height === null) continue;

    parsed.push(
      clampAnnotation({
        id,
        kind,
        pageIndex,
        x,
        y,
        width,
        height,
        color,
        opacity,
        strokeWidth,
        fontSize,
        text: typeof item.text === "string" ? item.text : undefined,
        title: typeof item.title === "string" ? item.title : undefined,
      }),
    );
  }
  return parsed;
}

export function serializeAnnotations(annotations: readonly PdfAnnotation[]): string {
  return JSON.stringify(annotations.map(clampAnnotation));
}

export function parseFormValues(raw: unknown): FormValuesMap {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};

  const result: FormValuesMap = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    if (!key) continue;
    if (typeof value === "string" || typeof value === "boolean") {
      result[key] = value;
    } else if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) {
      result[key] = value;
    }
  }
  return result;
}

export function serializeFormValues(values: FormValuesMap): string {
  return JSON.stringify(values);
}

/**
 * Counts how many form fields have values that differ from their initial values
 * (or are non-empty when initial values are not supplied).
 */
export function countModifiedFormFields(values: FormValuesMap, initialFields?: readonly DetectedFormField[]): number {
  if (!initialFields) {
    return Object.values(values).filter((value) => {
      if (typeof value === "boolean") return value;
      if (typeof value === "string") return value.trim().length > 0;
      return value.length > 0;
    }).length;
  }
  let count = 0;
  for (const field of initialFields) {
    if (!Object.hasOwn(values, field.name)) continue;
    const current = values[field.name];
    const initial = field.value;
    if (Array.isArray(current) && Array.isArray(initial)) {
      if (current.length !== initial.length || current.some((v, i) => v !== initial[i])) {
        count += 1;
      }
    } else if (current !== initial) {
      count += 1;
    }
  }
  return count;
}

/**
 * Standard Helvetica uses WinAnsi encoding; normalize unsupported characters
 * gracefully so PDF text rendering never throws on smart punctuation or emojis.
 */
export function toWinAnsiSafe(value: string): string {
  const replaced = value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2013/g, "-")
    .replace(/\u2014/g, "--")
    .replace(/\u2026/g, "...")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  let output = "";
  for (const ch of replaced) {
    const code = ch.charCodeAt(0);
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || ch === "\n") {
      output += ch;
    } else if (code === 0x09) {
      output += " ";
    }
  }
  return output;
}

export function humanizeFieldName(name: string): string {
  const leaf = name.split(".").pop() ?? name;
  return leaf
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[a-z]/, (char) => char.toUpperCase());
}

/**
 * Translates an annotation by `(dx, dy)` in normalized page space, keeping
 * arrows and ink strokes intact.
 */
export function translateAnnotation(annotation: PdfAnnotation, dx: number, dy: number): PdfAnnotation {
  const clampedDx = clamp(dx, -annotation.x, Math.max(0, 1 - annotation.x - annotation.width));
  const clampedDy = clamp(dy, -annotation.y, Math.max(0, 1 - annotation.y - annotation.height));

  if (annotation.kind === "arrow" && annotation.start && annotation.end) {
    return clampAnnotation({
      ...annotation,
      start: { x: annotation.start.x + clampedDx, y: annotation.start.y + clampedDy },
      end: { x: annotation.end.x + clampedDx, y: annotation.end.y + clampedDy },
    });
  }

  if (annotation.kind === "ink" && annotation.points) {
    return clampAnnotation({
      ...annotation,
      points: annotation.points.map((pt) => ({ x: pt.x + clampedDx, y: pt.y + clampedDy })),
    });
  }

  return clampAnnotation({
    ...annotation,
    x: annotation.x + clampedDx,
    y: annotation.y + clampedDy,
  });
}

// ---------------------------------------------------------------------------
// Table Extraction Engine (positional X/Y row & column clustering)
// ---------------------------------------------------------------------------

type SpanItem = {
  readonly text: string;
  readonly x1: number;
  readonly x2: number;
  readonly yCenter: number;
  readonly height: number;
};

type RowCluster = {
  yCenter: number;
  items: SpanItem[];
};

function mergeRowSpans(items: readonly SpanItem[], colTolerance: number): SpanItem[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => a.x1 - b.x1);
  const merged: SpanItem[] = [];
  for (const item of sorted) {
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push({ ...item });
      continue;
    }
    const gap = item.x1 - prev.x2;
    const inlineGapLimit = Math.min(colTolerance * 0.55, Math.max(0.006, prev.height * 0.65));
    if (gap <= inlineGapLimit) {
      const joiner = gap > prev.height * 0.14 && !prev.text.endsWith(" ") && !item.text.startsWith(" ") ? " " : "";
      merged[merged.length - 1] = {
        text: `${prev.text}${joiner}${item.text}`,
        x1: Math.min(prev.x1, item.x1),
        x2: Math.max(prev.x2, item.x2),
        yCenter: (prev.yCenter + item.yCenter) / 2,
        height: Math.max(prev.height, item.height),
      };
    } else {
      merged.push({ ...item });
    }
  }
  return merged;
}

function clusterRows(items: readonly ToolPageTextItem[], rowTolerance: number): RowCluster[] {
  const usable: SpanItem[] = [];
  for (const item of items) {
    const trimmed = item.str.trim();
    if (!trimmed) continue;
    const w = Math.max(0.001, item.width);
    const h = Math.max(0.004, item.height);
    usable.push({
      text: trimmed,
      x1: item.x,
      x2: item.x + w,
      yCenter: item.y + h / 2,
      height: h,
    });
  }

  usable.sort((a, b) => a.yCenter - b.yCenter || a.x1 - b.x1);

  const rows: RowCluster[] = [];
  for (const span of usable) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(span.yCenter - last.yCenter) <= rowTolerance) {
      last.items.push(span);
      const count = last.items.length;
      last.yCenter = last.yCenter + (span.yCenter - last.yCenter) / count;
    } else {
      rows.push({ yCenter: span.yCenter, items: [span] });
    }
  }
  return rows;
}

type ColumnInterval = {
  minX: number;
  maxX: number;
};

type VisualLine = {
  readonly yCenter: number;
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
  readonly minX: number;
  readonly maxX: number;
  readonly spans: SpanItem[];
};

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function toVisualLines(rowClusters: readonly RowCluster[], colTolerance: number): VisualLine[] {
  const lines: VisualLine[] = [];
  for (const row of rowClusters) {
    const spans = mergeRowSpans(row.items, colTolerance);
    if (spans.length === 0) continue;
    let top = 1;
    let bottom = 0;
    let maxHeight = 0.004;
    let minX = 1;
    let maxX = 0;
    for (const span of spans) {
      const spanTop = span.yCenter - span.height / 2;
      const spanBottom = span.yCenter + span.height / 2;
      if (spanTop < top) top = spanTop;
      if (spanBottom > bottom) bottom = spanBottom;
      if (span.height > maxHeight) maxHeight = span.height;
      if (span.x1 < minX) minX = span.x1;
      if (span.x2 > maxX) maxX = span.x2;
    }
    lines.push({
      yCenter: row.yCenter,
      top,
      bottom,
      height: maxHeight,
      minX,
      maxX,
      spans,
    });
  }
  return lines;
}

function buildColumnIntervals(rowSpansList: readonly (readonly SpanItem[])[], colTolerance: number): ColumnInterval[] {
  const allSpans = rowSpansList.flat().sort((a, b) => a.x1 - b.x1);
  const columns: ColumnInterval[] = [];

  for (const span of allSpans) {
    // Find existing column that overlaps or lies within colTolerance of this span.
    let bestColIndex = -1;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < columns.length; i += 1) {
      const col = columns[i]!;
      const overlap = Math.min(col.maxX, span.x2) - Math.max(col.minX, span.x1);
      if (overlap > -colTolerance * 0.45) {
        const centerDist = Math.abs((col.minX + col.maxX) / 2 - (span.x1 + span.x2) / 2);
        const score = overlap - centerDist * 0.25;
        if (score > bestScore) {
          bestScore = score;
          bestColIndex = i;
        }
      }
    }

    if (bestColIndex >= 0) {
      const col = columns[bestColIndex]!;
      col.minX = Math.min(col.minX, span.x1);
      col.maxX = Math.max(col.maxX, span.x2);
    } else {
      columns.push({ minX: span.x1, maxX: span.x2 });
    }
  }

  // Merge any columns that grew into each other and sort left-to-right.
  columns.sort((a, b) => a.minX - b.minX);
  const consolidated: ColumnInterval[] = [];
  for (const col of columns) {
    const prev = consolidated[consolidated.length - 1];
    if (prev && col.minX <= prev.maxX + colTolerance * 0.25) {
      prev.maxX = Math.max(prev.maxX, col.maxX);
    } else {
      consolidated.push({ ...col });
    }
  }
  return consolidated;
}

/**
 * Checks whether a single-span line sits cleanly inside one of the established
 * table column corridors without spanning across neighboring columns (as a
 * full-width heading, paragraph, or page footer would).
 */
function spanAlignsWithColumnCorridor(
  span: SpanItem,
  columns: readonly ColumnInterval[],
  colTolerance: number,
): boolean {
  if (columns.length < 2) return false;
  const edgeSlack = Math.max(colTolerance * 1.1, 0.022);
  const bleedAllowance = colTolerance * 0.25;

  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i]!;
    const prevCol = i > 0 ? columns[i - 1]! : null;
    const nextCol = i < columns.length - 1 ? columns[i + 1]! : null;

    if (prevCol && span.x1 < prevCol.maxX - bleedAllowance) continue;
    if (nextCol && span.x2 > nextCol.minX + bleedAllowance) continue;
    if (!prevCol && span.x1 < col.minX - edgeSlack) continue;
    if (!nextCol && span.x2 > col.maxX + Math.max(colTolerance * 2.2, 0.055)) continue;

    const overlapsCol = span.x2 >= col.minX - edgeSlack && span.x1 <= col.maxX + edgeSlack;
    if (!overlapsCol) continue;

    const leftAligned = Math.abs(span.x1 - col.minX) <= Math.max(colTolerance * 1.5, 0.035);
    const contained = span.x1 >= col.minX - 0.015 && span.x2 <= col.maxX + 0.015;
    if (leftAligned || contained) {
      return true;
    }
  }
  return false;
}

/**
 * Filters horizontal ruling lines to those spanning at least 45% of the table
 * width and deduplicates overlapping border strokes.
 */
function filterTableHorizontalRules(
  horizontalLines: readonly TableHorizontalRule[] | undefined,
  tableMinX: number,
  tableMaxX: number,
): number[] {
  if (!horizontalLines || horizontalLines.length === 0) return [];
  const tableWidth = Math.max(0.01, tableMaxX - tableMinX);
  const ys: number[] = [];
  for (const rule of horizontalLines) {
    if (!Number.isFinite(rule.y) || !Number.isFinite(rule.x1) || !Number.isFinite(rule.x2)) continue;
    const rx1 = Math.min(rule.x1, rule.x2);
    const rx2 = Math.max(rule.x1, rule.x2);
    const overlap = Math.min(rx2, tableMaxX + 0.02) - Math.max(rx1, tableMinX - 0.02);
    if (overlap >= tableWidth * 0.45) {
      ys.push(rule.y);
    }
  }
  ys.sort((a, b) => a - b);
  const deduped: number[] = [];
  for (const y of ys) {
    const prev = deduped[deduped.length - 1];
    if (prev === undefined || y - prev > 0.003) {
      deduped.push(y);
    }
  }
  return deduped;
}

function hasRuleBetween(rules: readonly number[], yAbove: number, yBelow: number): boolean {
  for (const ry of rules) {
    if (ry > yAbove && ry < yBelow) return true;
    if (ry >= yBelow) break;
  }
  return false;
}

function joinWrappedCellText(existing: string, continuation: string): string {
  if (!existing) return continuation;
  if (!continuation) return existing;
  if (existing.endsWith("\u00ad")) {
    return `${existing.slice(0, -1)}${continuation}`;
  }
  return `${existing} ${continuation}`;
}

/**
 * Merges visually wrapped continuation lines inside multi-line cells back into
 * their parent logical table rows while preserving single-line dense rows and
 * header rows.
 */
function mergeWrappedTableRows(
  rawGrid: readonly string[][],
  visualLines: readonly VisualLine[],
  colCount: number,
  options: {
    readonly firstRowIsHeader: boolean;
    readonly tableMinX: number;
    readonly tableMaxX: number;
    readonly horizontalLines?: readonly TableHorizontalRule[];
  },
): string[][] {
  const n = rawGrid.length;
  if (n <= 1) return rawGrid.map((row) => [...row]);

  const medianHeight = Math.max(0.005, computeMedian(visualLines.map((line) => line.height)));
  const rules = filterTableHorizontalRules(options.horizontalLines, options.tableMinX, options.tableMaxX);
  const internalRules = rules.filter((ry) => ry > visualLines[0]!.yCenter && ry < visualLines[n - 1]!.yCenter);

  // Determine whether horizontal rules partition multiple body rows (as opposed
  // to a single header-only divider or booktabs header+footer rules).
  const ruleBandCounts: number[] = [];
  if (internalRules.length >= 2) {
    let count = 1;
    for (let i = 1; i < n; i += 1) {
      if (hasRuleBetween(internalRules, visualLines[i - 1]!.yCenter, visualLines[i]!.yCenter)) {
        ruleBandCounts.push(count);
        count = 1;
      } else {
        count += 1;
      }
    }
    ruleBandCounts.push(count);
  }
  // Check if horizontal rules partition the table into compact per-row bands.
  const firstHeaderRuleBreak =
    internalRules.length >= 1
      ? visualLines.findIndex(
          (line, idx) => idx > 0 && hasRuleBetween(internalRules, visualLines[idx - 1]!.yCenter, line.yCenter),
        )
      : -1;

  // Analyze vertical gaps between consecutive body lines to detect bimodal
  // spacing (tight intra-cell wrapped leading vs wider inter-row gaps).
  const gapStartIndex = options.firstRowIsHeader && n > 2 ? 2 : 1;
  const bodyGaps: number[] = [];
  for (let i = gapStartIndex; i < n; i += 1) {
    const dy = visualLines[i]!.yCenter - visualLines[i - 1]!.yCenter;
    if (dy > 0) bodyGaps.push(dy);
  }

  let hasBimodalGaps = false;
  let bimodalIntraMax = medianHeight * 1.85;
  let observedInterRowGap = 0;

  if (bodyGaps.length >= 2) {
    const sortedGaps = [...bodyGaps].sort((a, b) => a - b);
    let bestJumpRatio = 0;
    let bestSplitIndex = -1;
    for (let k = 1; k < sortedGaps.length; k += 1) {
      const lower = sortedGaps[k - 1]!;
      const upper = sortedGaps[k]!;
      if (lower > medianHeight * 1.95) break;
      const ratio = upper / Math.max(1e-6, lower);
      const diff = upper - lower;
      if (ratio >= 1.32 && diff >= medianHeight * 0.32 && ratio > bestJumpRatio) {
        bestJumpRatio = ratio;
        bestSplitIndex = k;
      }
    }
    if (bestSplitIndex > 0) {
      hasBimodalGaps = true;
      bimodalIntraMax = (sortedGaps[bestSplitIndex - 1]! + sortedGaps[bestSplitIndex]!) / 2;
      observedInterRowGap = computeMedian(sortedGaps.slice(bestSplitIndex));
    }
  }

  // Also allow structurally sparse continuation lines (e.g. a bold cell title
  // followed by a slightly looser subtitle gap inside the same cell) up to
  // standard tight leading, provided the gap stays strictly below any larger
  // observed inter-row gap.
  const sparseIntraCap =
    observedInterRowGap > medianHeight * 2.0
      ? Math.min(medianHeight * 1.85, observedInterRowGap * 0.85)
      : medianHeight * 1.85;
  const maxCheckableGap = Math.max(bimodalIntraMax, sparseIntraCap);

  // If the table has dense horizontal row rules (e.g. every row is ruled with
  // <= 8 visual lines per band, and there are >= 3 ruled bands or all bands are
  // bounded), lines inside a single ruled band with tight leading belong together.
  const hasFullBodyRules = ruleBandCounts.length >= 3 && Math.max(...ruleBandCounts) <= 8;

  const filledMasks: boolean[][] = rawGrid.map((row) => row.map((cell) => cell.length > 0));
  const filledCounts: number[] = filledMasks.map((mask) => mask.reduce((sum, filled) => sum + (filled ? 1 : 0), 0));

  const mergedRows: string[][] = [[...rawGrid[0]!]];
  let currentStartIdx = 0;
  let currentRowStartCount = filledCounts[0]!;
  let currentRowSeenCols = [...filledMasks[0]!];

  for (let i = 1; i < n; i += 1) {
    const prevLine = visualLines[i - 1]!;
    const currLine = visualLines[i]!;
    const dy = currLine.yCenter - prevLine.yCenter;
    const prevMask = filledMasks[i - 1]!;
    const currMask = filledMasks[i]!;
    const currCount = filledCounts[i]!;

    let isContinuation = false;

    // 1. Horizontal ruling line between i-1 and i is always an authoritative row break.
    const separatedByRule = hasRuleBetween(internalRules, prevLine.yCenter, currLine.yCenter);

    if (!separatedByRule) {
      // 2. Protect the header row (row 0) from absorbing data row 1 unless
      //    explicit horizontal rules enclose a compact multi-line header band.
      const isHeaderRow = options.firstRowIsHeader && currentStartIdx === 0;
      const enclosedMultiLineHeader =
        isHeaderRow &&
        firstHeaderRuleBreak > 1 &&
        firstHeaderRuleBreak <= 3 &&
        i < firstHeaderRuleBreak &&
        dy <= medianHeight * 1.85;

      if (!isHeaderRow || enclosedMultiLineHeader) {
        if (enclosedMultiLineHeader) {
          isContinuation = true;
        } else if (dy <= maxCheckableGap) {
          // Check whether a column that had text earlier in the current row
          // became empty on the previous line and now re-populates (strong
          // new-row signal on multi-line tables without extra vertical padding).
          let reopensClosedColumn = false;
          for (let c = 0; c < colCount; c += 1) {
            if (currentRowSeenCols[c] && !prevMask[c] && currMask[c]) {
              reopensClosedColumn = true;
              break;
            }
          }
          // Ignore tiny sub-line vertical staggers between columns when evaluating
          // column reopening; a real new row advances by roughly a full line height.
          const isSignificantReopen =
            reopensClosedColumn &&
            dy >= medianHeight * 0.85 &&
            (currCount >= 2 ||
              currCount >= currentRowStartCount ||
              Boolean(currentRowSeenCols[0] && !prevMask[0] && currMask[0]));

          if (!isSignificantReopen || hasFullBodyRules) {
            if (hasFullBodyRules && dy <= bimodalIntraMax) {
              isContinuation = true;
            } else if (hasBimodalGaps && dy <= bimodalIntraMax) {
              // Strong bimodal spacing places this line strictly inside the
              // tight intra-cell leading cluster (below the inter-row gap).
              isContinuation = true;
            } else if (dy <= sparseIntraCap) {
              // Uniform spacing or slightly looser subtitle gap inside a cell:
              // require strict structural sparsity so tightly-packed single-line
              // dense tables never over-merge.
              let subsetOfPrev = true;
              for (let c = 0; c < colCount; c += 1) {
                if (currMask[c] && !prevMask[c]) {
                  subsetOfPrev = false;
                  break;
                }
              }
              if (currCount > 0 && currCount < currentRowStartCount && subsetOfPrev) {
                isContinuation = true;
              }
            }
          }
        }
      }
    }

    if (isContinuation) {
      const targetRow = mergedRows[mergedRows.length - 1]!;
      const lineCells = rawGrid[i]!;
      for (let c = 0; c < colCount; c += 1) {
        const addition = lineCells[c] ?? "";
        if (addition) {
          targetRow[c] = joinWrappedCellText(targetRow[c] ?? "", addition);
          currentRowSeenCols[c] = true;
        }
      }
    } else {
      mergedRows.push([...rawGrid[i]!]);
      currentStartIdx = i;
      currentRowStartCount = currCount;
      currentRowSeenCols = [...currMask];
    }
  }

  return mergedRows;
}

/**
 * Extracts a structured rectangular table from normalized page text items
 * inside `region` using positional X/Y row & column clustering and wrapped
 * multi-line cell merging.
 */
export function extractTableFromTextItems(
  items: readonly ToolPageTextItem[],
  region: TableRegion,
  options?: TableExtractionOptions,
): ExtractedTable {
  const rowTolerance = clamp(options?.rowTolerance ?? DEFAULT_ROW_TOLERANCE, 0.002, 0.04);
  const colTolerance = clamp(options?.colTolerance ?? DEFAULT_COL_TOLERANCE, 0.004, 0.08);
  const firstRowIsHeader = options?.firstRowIsHeader ?? true;

  const rx1 = clamp(region.x, 0, 1);
  const ry1 = clamp(region.y, 0, 1);
  const rx2 = clamp(region.x + region.width, 0, 1);
  const ry2 = clamp(region.y + region.height, 0, 1);

  const inside = items.filter((item) => {
    if (!item.str.trim()) return false;
    const cx = item.x + item.width / 2;
    const cy = item.y + item.height / 2;
    return cx >= rx1 && cx <= rx2 && cy >= ry1 && cy <= ry2;
  });

  if (inside.length === 0) {
    return { rows: [], region, itemCount: 0 };
  }

  const rowClusters = clusterRows(inside, rowTolerance);
  const visualLines = toVisualLines(rowClusters, colTolerance);
  if (visualLines.length === 0) {
    return { rows: [], region, itemCount: inside.length };
  }

  const consolidated = buildColumnIntervals(
    visualLines.map((line) => line.spans),
    colTolerance,
  );

  const colCount = Math.max(1, consolidated.length);
  const rawGrid: string[][] = visualLines.map((line) => {
    const cells = Array.from({ length: colCount }, () => "");
    for (const span of line.spans) {
      const spanCenter = (span.x1 + span.x2) / 2;
      let targetCol = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < consolidated.length; i += 1) {
        const col = consolidated[i]!;
        if (spanCenter >= col.minX && spanCenter <= col.maxX) {
          targetCol = i;
          bestDist = 0;
          break;
        }
        const dist = Math.min(Math.abs(spanCenter - col.minX), Math.abs(spanCenter - col.maxX));
        if (dist < bestDist) {
          bestDist = dist;
          targetCol = i;
        }
      }
      cells[targetCol] = cells[targetCol] ? `${cells[targetCol]} ${span.text}` : span.text;
    }
    return cells;
  });

  const tableMinX = consolidated[0]?.minX ?? rx1;
  const tableMaxX = consolidated[consolidated.length - 1]?.maxX ?? rx2;
  const rows = mergeWrappedTableRows(rawGrid, visualLines, colCount, {
    firstRowIsHeader,
    tableMinX,
    tableMaxX,
    horizontalLines: options?.horizontalLines,
  });

  return {
    rows,
    region,
    itemCount: inside.length,
  };
}

/**
 * Automatically detects the strongest tabular region on a PDF page by finding
 * contiguous multi-column bands of text spans, preserving column-aligned
 * wrapped continuation lines inside and at the tail of multi-line rows.
 */
export function autoDetectTableRegion(
  items: readonly ToolPageTextItem[],
  options?: TableExtractionOptions,
): TableRegion | null {
  const rowTolerance = clamp(options?.rowTolerance ?? DEFAULT_ROW_TOLERANCE, 0.002, 0.04);
  const colTolerance = clamp(options?.colTolerance ?? DEFAULT_COL_TOLERANCE, 0.004, 0.08);
  const rowClusters = clusterRows(items, rowTolerance);
  if (rowClusters.length === 0) return null;

  const lines = toVisualLines(rowClusters, colTolerance);
  if (lines.length === 0) return null;

  const medianLineHeight = Math.max(0.006, computeMedian(lines.map((line) => line.height)));
  const maxContinuationStep = Math.max(medianLineHeight * 3.0, 0.048);

  type Band = {
    start: number;
    end: number;
    multiRows: number;
    totalCols: number;
    minX: number;
    maxX: number;
    multiRowSpans: SpanItem[][];
    columns: ColumnInterval[];
    pendingIndices: number[];
    tightSteps: number[];
  };

  const bands: Band[] = [];
  let active: Band | null = null;

  const startBand = (index: number, line: VisualLine): Band => ({
    start: index,
    end: index,
    multiRows: 1,
    totalCols: line.spans.length,
    minX: line.minX,
    maxX: line.maxX,
    multiRowSpans: [line.spans],
    columns: buildColumnIntervals([line.spans], colTolerance),
    pendingIndices: [],
    tightSteps: [],
  });

  const finalizeBand = (band: Band) => {
    if (band.pendingIndices.length > 0 && band.columns.length >= 2) {
      const tableMinX = band.columns[0]!.minX;
      const tableMaxX = band.columns[band.columns.length - 1]!.maxX;
      const rules = filterTableHorizontalRules(options?.horizontalLines, tableMinX, tableMaxX);

      const intraLimit =
        band.tightSteps.length > 0
          ? Math.min(Math.max(computeMedian(band.tightSteps) * 1.4, medianLineHeight * 1.85), medianLineHeight * 2.15)
          : Math.max(medianLineHeight * 1.9, 0.025);

      for (const idx of band.pendingIndices) {
        const prevLine = lines[band.end]!;
        const currLine = lines[idx]!;
        const dy = currLine.yCenter - prevLine.yCenter;
        if (rules.length > 0 && hasRuleBetween(rules, prevLine.yCenter, currLine.yCenter)) {
          break;
        }
        if (
          dy <= intraLimit &&
          currLine.spans.length === 1 &&
          spanAlignsWithColumnCorridor(currLine.spans[0]!, band.columns, colTolerance)
        ) {
          band.end = idx;
          if (currLine.minX < band.minX) band.minX = currLine.minX;
          if (currLine.maxX > band.maxX) band.maxX = currLine.maxX;
        } else {
          break;
        }
      }
    }
    band.pendingIndices = [];
    bands.push(band);
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const isMulti = line.spans.length >= 2;

    if (isMulti) {
      if (!active) {
        active = startBand(i, line);
      } else {
        const lastIdx =
          active.pendingIndices.length > 0 ? active.pendingIndices[active.pendingIndices.length - 1]! : active.end;
        const gapFromLast = line.yCenter - lines[lastIdx]!.yCenter;
        const gapFromLastMulti = line.yCenter - lines[active.end]!.yCenter;
        const horizontalOverlap = Math.min(active.maxX, line.maxX) - Math.max(active.minX, line.minX);
        const maxGapFromLast = active.pendingIndices.length > 0 ? Math.max(medianLineHeight * 4.5, 0.085) : 0.12;
        const maxGapFromLastMulti = active.pendingIndices.length > 0 ? 0.28 : 0.12;

        if (gapFromLast <= maxGapFromLast && gapFromLastMulti <= maxGapFromLastMulti && horizontalOverlap > 0) {
          // Record observed tight vertical steps so trailing wrapped lines of the
          // last row can be calibrated to this table's actual line leading.
          let prevIdx = active.end;
          for (const pendingIdx of [...active.pendingIndices, i]) {
            const step = lines[pendingIdx]!.yCenter - lines[prevIdx]!.yCenter;
            if (step > 0 && step <= medianLineHeight * 1.9) {
              active.tightSteps.push(step);
            }
            if (lines[pendingIdx]!.minX < active.minX) active.minX = lines[pendingIdx]!.minX;
            if (lines[pendingIdx]!.maxX > active.maxX) active.maxX = lines[pendingIdx]!.maxX;
            prevIdx = pendingIdx;
          }

          active.pendingIndices = [];
          active.end = i;
          active.multiRows += 1;
          active.totalCols += line.spans.length;
          active.multiRowSpans.push(line.spans);
          active.columns = buildColumnIntervals(active.multiRowSpans, colTolerance);
        } else {
          finalizeBand(active);
          active = startBand(i, line);
        }
      }
    } else if (active) {
      const lastIdx =
        active.pendingIndices.length > 0 ? active.pendingIndices[active.pendingIndices.length - 1]! : active.end;
      const prevLine = lines[lastIdx]!;
      const dy = line.yCenter - prevLine.yCenter;
      const singleSpan = line.spans[0];
      const aligned =
        singleSpan !== undefined &&
        active.columns.length >= 2 &&
        spanAlignsWithColumnCorridor(singleSpan, active.columns, colTolerance);

      if (dy <= maxContinuationStep && aligned) {
        active.pendingIndices.push(i);
      } else {
        finalizeBand(active);
        active = null;
      }
    }
  }
  if (active) finalizeBand(active);

  // Pick the highest-scoring multi-row band (at least 2 multi-column rows).
  const candidateBands = bands.filter((band) => band.multiRows >= 2);
  let selectedStart = 0;
  let selectedEnd = lines.length - 1;
  if (candidateBands.length > 0) {
    candidateBands.sort((a, b) => b.totalCols * b.multiRows - a.totalCols * a.multiRows);
    const best = candidateBands[0]!;
    selectedStart = best.start;
    selectedEnd = best.end;
  }

  const selectedRows = lines.slice(selectedStart, selectedEnd + 1);

  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const row of selectedRows) {
    if (row.minX < minX) minX = row.minX;
    if (row.top < minY) minY = row.top;
    if (row.maxX > maxX) maxX = row.maxX;
    if (row.bottom > maxY) maxY = row.bottom;
  }

  if (maxX <= minX || maxY <= minY) return null;
  const padX = 0.015;
  const defaultPadY = Math.max(0.012, medianLineHeight * 0.65);
  const prevOutside = selectedStart > 0 ? lines[selectedStart - 1] : undefined;
  const nextOutside = selectedEnd < lines.length - 1 ? lines[selectedEnd + 1] : undefined;
  const padTop = prevOutside ? clamp((minY - prevOutside.bottom) * 0.45, 0.003, defaultPadY) : defaultPadY;
  const padBottom = nextOutside ? clamp((nextOutside.top - maxY) * 0.45, 0.003, defaultPadY) : defaultPadY;

  const x = clamp(minX - padX, 0, 0.95);
  const y = clamp(minY - padTop, 0, 0.95);
  const x2 = clamp(maxX + padX, x + 0.04, 1);
  const y2 = clamp(maxY + padBottom, y + 0.04, 1);
  return {
    x: round5(x),
    y: round5(y),
    width: round5(x2 - x),
    height: round5(y2 - y),
  };
}

export function cleanEmptyRowsAndCols(rows: readonly (readonly string[])[]): string[][] {
  const nonEmptyRows = rows
    .map((row) => row.map((cell) => cell.trim()))
    .filter((row) => row.some((cell) => cell.length > 0));
  if (nonEmptyRows.length === 0) return [];

  const maxCols = Math.max(...nonEmptyRows.map((row) => row.length));
  const keepColIndexes: number[] = [];
  for (let col = 0; col < maxCols; col += 1) {
    if (nonEmptyRows.some((row) => (row[col] ?? "").length > 0)) {
      keepColIndexes.push(col);
    }
  }
  if (keepColIndexes.length === 0) return [];

  return nonEmptyRows.map((row) => keepColIndexes.map((col) => row[col] ?? ""));
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function tableToCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map((cell) => escapeCsvCell(cell ?? "")).join(",")).join("\n");
}

export function tableToJson(rows: readonly (readonly string[])[], hasHeader: boolean): string {
  if (rows.length === 0) return "[]";
  if (!hasHeader || rows.length === 1) {
    return JSON.stringify(rows, null, 2);
  }
  const rawHeaders = rows[0]!;
  const seen = new Map<string, number>();
  const headers = rawHeaders.map((header, index) => {
    const base = header.trim() || `Column ${index + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base} (${count})`;
  });

  const objects = rows.slice(1).map((row) => {
    const entry: Record<string, string> = {};
    for (let i = 0; i < headers.length; i += 1) {
      entry[headers[i]!] = row[i] ?? "";
    }
    return entry;
  });
  return JSON.stringify(objects, null, 2);
}

function escapeMarkdownCell(value: string): string {
  return (value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function tableToMarkdown(rows: readonly (readonly string[])[], hasHeader: boolean): string {
  if (rows.length === 0) return "";
  const colCount = Math.max(...rows.map((row) => row.length));
  if (colCount === 0) return "";

  const headerRow = hasHeader ? rows[0]! : Array.from({ length: colCount }, (_, index) => `Column ${index + 1}`);
  const bodyRows = hasHeader ? rows.slice(1) : rows;

  const formatRow = (cells: readonly string[]) =>
    `| ${Array.from({ length: colCount }, (_, i) => escapeMarkdownCell(cells[i] ?? "")).join(" | ")} |`;

  const divider = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  return [formatRow(headerRow), divider, ...bodyRows.map(formatRow)].join("\n");
}

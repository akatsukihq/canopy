export type PlacementKind = "signature" | "text" | "date" | "checkmark";

export type SignPlacement = {
  readonly id: string;
  readonly kind: PlacementKind;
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
  /** PNG data URL for signature placements. */
  readonly dataUrl?: string;
  /** Text content for text or date placements. */
  readonly text?: string;
  /** Six-digit hex ink color for text, date, or checkmark placements. */
  readonly color?: string;
  /** Optional display label for signature placements. */
  readonly label?: string;
};

export type SignPdfSettings = {
  readonly placementsJson: string;
};

export const MIN_PLACEMENT_SIZE = 0.025;
export const DEFAULT_INK_COLOR = "#111827";

export const INK_SWATCHES = [
  { value: "#111827", label: "Ink Black" },
  { value: "#1d4ed8", label: "Royal Blue" },
  { value: "#b91c1c", label: "Crimson" },
] as const;

const HEX6 = /^#([0-9a-f]{6})$/i;
const HEX3 = /^#([0-9a-f]{3})$/i;
const VALID_KINDS = new Set<PlacementKind>(["signature", "text", "date", "checkmark"]);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeInkColor(value: unknown, fallback = DEFAULT_INK_COLOR): string {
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
  const normalized = normalizeInkColor(hex);
  const r = Number.parseInt(normalized.slice(1, 3), 16) / 255;
  const g = Number.parseInt(normalized.slice(3, 5), 16) / 255;
  const b = Number.parseInt(normalized.slice(5, 7), 16) / 255;
  return { r, g, b };
}

export function clampPlacement(placement: SignPlacement): SignPlacement {
  const width = clamp(Number.isFinite(placement.width) ? placement.width : 0.2, MIN_PLACEMENT_SIZE, 1);
  const height = clamp(Number.isFinite(placement.height) ? placement.height : 0.08, MIN_PLACEMENT_SIZE, 1);
  const x = clamp(Number.isFinite(placement.x) ? placement.x : 0.1, 0, Math.max(0, 1 - width));
  const y = clamp(Number.isFinite(placement.y) ? placement.y : 0.1, 0, Math.max(0, 1 - height));
  const pageIndex = Number.isInteger(placement.pageIndex) && placement.pageIndex >= 0 ? placement.pageIndex : 0;

  return {
    ...placement,
    pageIndex,
    x: Number(x.toFixed(5)),
    y: Number(y.toFixed(5)),
    width: Number(width.toFixed(5)),
    height: Number(height.toFixed(5)),
    ...(placement.color ? { color: normalizeInkColor(placement.color) } : {}),
  };
}

export function parsePlacements(raw: unknown): SignPlacement[] {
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

  const parsed: SignPlacement[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const entry = list[index];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const kind =
      typeof item.kind === "string" && VALID_KINDS.has(item.kind as PlacementKind)
        ? (item.kind as PlacementKind)
        : null;
    if (!kind) continue;

    const rawPageIndex =
      typeof item.pageIndex === "number" && Number.isInteger(item.pageIndex) && item.pageIndex >= 0
        ? item.pageIndex
        : typeof item.page === "number" && Number.isInteger(item.page) && item.page >= 1
          ? item.page - 1
          : null;
    if (rawPageIndex === null) continue;

    const x = typeof item.x === "number" && Number.isFinite(item.x) ? item.x : null;
    const y = typeof item.y === "number" && Number.isFinite(item.y) ? item.y : null;
    const width = typeof item.width === "number" && Number.isFinite(item.width) ? item.width : null;
    const height = typeof item.height === "number" && Number.isFinite(item.height) ? item.height : null;
    if (x === null || y === null || width === null || height === null) continue;

    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `item-${index + 1}`;

    if (kind === "signature") {
      if (typeof item.dataUrl !== "string" || !item.dataUrl.startsWith("data:image/png;base64,")) continue;
      parsed.push(
        clampPlacement({
          id,
          kind,
          pageIndex: rawPageIndex,
          x,
          y,
          width,
          height,
          dataUrl: item.dataUrl,
          label: typeof item.label === "string" ? item.label.slice(0, 60) : undefined,
        }),
      );
      continue;
    }

    parsed.push(
      clampPlacement({
        id,
        kind,
        pageIndex: rawPageIndex,
        x,
        y,
        width,
        height,
        text: typeof item.text === "string" ? item.text.slice(0, 200) : undefined,
        color: normalizeInkColor(item.color),
      }),
    );
  }
  return parsed;
}

export function serializePlacements(placements: readonly SignPlacement[]): string {
  return JSON.stringify(placements.map(clampPlacement));
}

export function decodePngDataUrl(dataUrl: string): Uint8Array | null {
  const prefix = "data:image/png;base64,";
  if (!dataUrl.startsWith(prefix)) return null;
  const base64 = dataUrl.slice(prefix.length).replace(/\s+/g, "");
  if (!base64) return null;
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function formatTodayDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function repeatPlacementAcrossPages(
  source: SignPlacement,
  pageCount: number,
  existing: readonly SignPlacement[],
): SignPlacement[] {
  const next = [...existing];
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    if (pageIndex === source.pageIndex) continue;
    const duplicate = existing.some(
      (item) =>
        item.pageIndex === pageIndex &&
        item.kind === source.kind &&
        Math.abs(item.x - source.x) < 0.005 &&
        Math.abs(item.y - source.y) < 0.005,
    );
    if (duplicate) continue;
    next.push(
      clampPlacement({
        ...source,
        id: crypto.randomUUID(),
        pageIndex,
      }),
    );
  }
  return next;
}

export function summarizePlacements(placements: readonly SignPlacement[], pageCount: number) {
  const pages = new Set<number>();
  let signatures = 0;
  let stamps = 0;
  for (const item of placements) {
    if (item.pageIndex >= 0 && item.pageIndex < pageCount) {
      pages.add(item.pageIndex + 1);
    }
    if (item.kind === "signature") signatures += 1;
    else stamps += 1;
  }
  return {
    total: placements.length,
    signatures,
    stamps,
    affectedPages: [...pages].sort((a, b) => a - b),
  };
}

/**
 * Standard Helvetica uses WinAnsi encoding; replace unsupported characters
 * gracefully so PDF generation never throws on exotic symbols.
 */
export function toWinAnsiSafe(value: string): string {
  const replaced = value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2013/g, "-")
    .replace(/\u2014/g, "--")
    .replace(/\u2026/g, "...")
    .replace(/\u00a0/g, " ");
  let output = "";
  for (const ch of replaced) {
    const code = ch.charCodeAt(0);
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      output += ch;
    } else if (code === 0x09) {
      output += " ";
    }
  }
  return output;
}

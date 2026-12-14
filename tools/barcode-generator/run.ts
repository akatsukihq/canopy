import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";

export type BarcodeFormat = "CODE128" | "EAN13" | "UPC" | "CODE39" | "ITF14" | "MSI" | "pharmacode";

type Settings = {
  readonly format: string;
  readonly width: number;
  readonly height: number;
  readonly displayValue: boolean;
  readonly lineColor: string;
  readonly background: string;
};

const VALID_FORMATS = new Set<BarcodeFormat>(["CODE128", "EAN13", "UPC", "CODE39", "ITF14", "MSI", "pharmacode"]);

function normalizeFormat(raw: string): BarcodeFormat {
  return VALID_FORMATS.has(raw as BarcodeFormat) ? (raw as BarcodeFormat) : "CODE128";
}

function sanitizeColor(value: string, fallback: string): string {
  const trimmed = value.trim();
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i.test(trimmed)) return trimmed;
  return fallback;
}

function computeGtinCheckDigit(digits: string, firstWeight: 1 | 3): number {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    const weight = index % 2 === 0 ? firstWeight : firstWeight === 1 ? 3 : 1;
    sum += Number(digits[index]) * weight;
  }
  return (10 - (sum % 10)) % 10;
}

export function validateBarcodeValue(value: string, format: BarcodeFormat): void {
  if (!value) {
    throw new ToolError("input-required", "Enter a barcode value.", "Type text or digits to generate a barcode.", {
      messageRef: { key: "errors.inputRequired" },
      recoveryMessage: { key: "recovery.inputRequired" },
    });
  }

  switch (format) {
    case "CODE128":
      if (!/^[\x20-\x7e]+$/.test(value)) {
        throw new ToolError(
          "invalid-code128",
          "CODE 128 supports standard printable ASCII characters only.",
          "Remove line breaks, emojis, or non-ASCII characters.",
        );
      }
      return;

    case "EAN13": {
      if (!/^\d{12,13}$/.test(value)) {
        throw new ToolError(
          "invalid-ean13",
          "EAN-13 requires 12 or 13 digits.",
          "Enter 12 digits (the check digit is calculated automatically) or a valid 13-digit EAN-13 number.",
        );
      }
      if (value.length === 13) {
        const expected = computeGtinCheckDigit(value.slice(0, 12), 1);
        const actual = Number(value[12]);
        if (actual !== expected) {
          throw new ToolError(
            "invalid-ean13-checkdigit",
            `Invalid EAN-13 check digit (expected ${expected}, got ${actual}).`,
            `Change the last digit to ${expected}, or enter only the first 12 digits to calculate it automatically.`,
          );
        }
      }
      return;
    }

    case "UPC": {
      if (!/^\d{11,12}$/.test(value)) {
        throw new ToolError(
          "invalid-upc",
          "UPC-A requires 11 or 12 digits.",
          "Enter 11 digits (the check digit is calculated automatically) or a valid 12-digit UPC-A number.",
        );
      }
      if (value.length === 12) {
        const expected = computeGtinCheckDigit(value.slice(0, 11), 3);
        const actual = Number(value[11]);
        if (actual !== expected) {
          throw new ToolError(
            "invalid-upc-checkdigit",
            `Invalid UPC-A check digit (expected ${expected}, got ${actual}).`,
            `Change the last digit to ${expected}, or enter only the first 11 digits to calculate it automatically.`,
          );
        }
      }
      return;
    }

    case "CODE39":
      if (!/^[0-9A-Z\-.\s$/+%]+$/.test(value)) {
        throw new ToolError(
          "invalid-code39",
          "CODE 39 supports uppercase letters (A–Z), digits (0–9), spaces, and - . $ / + %.",
          "Convert lowercase letters to uppercase and remove unsupported punctuation.",
        );
      }
      return;

    case "ITF14": {
      if (!/^\d{13,14}$/.test(value)) {
        throw new ToolError(
          "invalid-itf14",
          "ITF-14 requires 13 or 14 digits.",
          "Enter 13 digits (the check digit is calculated automatically) or a valid 14-digit ITF-14 number.",
        );
      }
      if (value.length === 14) {
        const expected = computeGtinCheckDigit(value.slice(0, 13), 3);
        const actual = Number(value[13]);
        if (actual !== expected) {
          throw new ToolError(
            "invalid-itf14-checkdigit",
            `Invalid ITF-14 check digit (expected ${expected}, got ${actual}).`,
            `Change the last digit to ${expected}, or enter only the first 13 digits to calculate it automatically.`,
          );
        }
      }
      return;
    }

    case "MSI":
      if (!/^\d+$/.test(value)) {
        throw new ToolError(
          "invalid-msi",
          "MSI barcodes accept digits (0–9) only.",
          "Remove letters, spaces, or symbols from the barcode value.",
        );
      }
      return;

    case "pharmacode": {
      if (!/^\d+$/.test(value)) {
        throw new ToolError(
          "invalid-pharmacode",
          "Pharmacode requires a whole number between 3 and 131070.",
          "Enter an integer from 3 to 131070 (for example, 12345).",
        );
      }
      const numeric = Number(value);
      if (!Number.isSafeInteger(numeric) || numeric < 3 || numeric > 131_070) {
        throw new ToolError(
          "invalid-pharmacode-range",
          "Pharmacode values must be between 3 and 131070.",
          "Enter a whole number in the range 3–131070.",
        );
      }
      return;
    }
  }
}

function parseSvgDimension(svg: SVGSVGElement, attr: "width" | "height"): number {
  const raw = svg.getAttribute(attr);
  if (raw) {
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed);
  }
  const viewBox = svg.getAttribute("viewBox");
  if (viewBox) {
    const parts = viewBox
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4) {
      const value = attr === "width" ? parts[2] : parts[3];
      if (Number.isFinite(value) && value > 0) return Math.round(value);
    }
  }
  return attr === "width" ? 320 : 120;
}

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  const value = ctx.input.text.trim();
  const format = normalizeFormat(ctx.settings.format);
  validateBarcodeValue(value, format);

  const width = Number.isFinite(ctx.settings.width) ? Math.max(1, Math.min(4, ctx.settings.width)) : 2;
  const height = Number.isFinite(ctx.settings.height) ? Math.max(30, Math.min(180, ctx.settings.height)) : 80;
  const displayValue = Boolean(ctx.settings.displayValue);
  const lineColor = sanitizeColor(ctx.settings.lineColor, "#0f172a");
  const background = sanitizeColor(ctx.settings.background, "#ffffff");

  const { default: JsBarcode } = await import("jsbarcode");
  ctx.signal.throwIfAborted();

  if (typeof document === "undefined") {
    throw new ToolError("dom-unavailable", "SVG barcode rendering requires a browser environment.");
  }

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  let valid = true;

  try {
    JsBarcode(svg, value, {
      format,
      width,
      height,
      displayValue,
      lineColor,
      background,
      margin: 14,
      fontSize: 16,
      valid: (ok) => {
        valid = ok;
      },
    });
  } catch (error) {
    throw new ToolError(
      "barcode-encode-failed",
      error instanceof Error && error.message
        ? `Could not encode value as ${format}: ${error.message}`
        : `This value is not valid for ${format}.`,
      "Check the format rules or switch to CODE 128 for general text and numbers.",
    );
  }

  if (!valid) {
    throw new ToolError(
      "barcode-invalid",
      `This value is not valid for the ${format} barcode format.`,
      "Check the required character set and length for this format, or switch to CODE 128.",
    );
  }

  if (!svg.getAttribute("xmlns")) {
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }

  const svgWidth = parseSvgDimension(svg, "width");
  const svgHeight = parseSvgDimension(svg, "height");
  const svgMarkup = new XMLSerializer().serializeToString(svg);
  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  const fileSlug = format.toLowerCase();

  return {
    render: "image",
    src: svgDataUrl,
    mime: "image/svg+xml",
    alt: `${format} barcode encoding ${value}`,
    width: svgWidth,
    height: svgHeight,
    downloadName: `barcode-${fileSlug}.svg`,
    artifacts: [
      {
        storage: "inline",
        content: svgMarkup,
        mimeType: "image/svg+xml;charset=utf-8",
        name: `barcode-${fileSlug}.svg`,
      },
    ],
    stats: [
      { label: "Format", value: format },
      { label: "Size", value: `${svgWidth} × ${svgHeight} px` },
    ],
  };
};

export default run;

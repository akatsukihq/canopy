import { readFile } from "node:fs/promises";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { init as initJpeg } from "@jsquash/jpeg/encode.js";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

import { openPdfInspectionSession } from "../lib/tool-framework/media/pdfRender.ts";
import { ToolError } from "../lib/tool-framework/run.ts";
import {
  beginWorkerJob,
  createToolJobState,
  createToolRunFile,
  createToolTextRequest,
  isToolWorkerMessage,
  isToolWorkerResponse,
  reduceWorkerJobState,
} from "../lib/tool-framework/workerProtocol.ts";
import { onPagesInspected, validate } from "../tools/redact-pdf/hooks.ts";
import {
  MAX_REDACTION_BOXES,
  MIN_BOX_SIZE,
  PII_CATEGORIES,
  clampBox,
  detectPiiMatches,
  findTextMatches,
  maskPreviewText,
  mergeUniqueRedactions,
  normalizeDpi,
  normalizeFillColor,
  normalizeFlattenScope,
  normalizeStyle,
  parseRedactions,
  redactSummary,
  repeatBoxAcrossPages,
  serializeRedactions,
} from "../tools/redact-pdf/plan.ts";
import run, { burnRedactionsOntoCanvas } from "../tools/redact-pdf/run.worker.ts";

// ---------------------------------------------------------------------------
// Helpers: in-memory 2D context mock & pixel-backed OffscreenCanvas stub
// ---------------------------------------------------------------------------

function parseCssColor(color) {
  if (typeof color !== "string") return [0, 0, 0, 255];
  const trimmed = color.trim().toLowerCase();
  const shortHex = /^#([0-9a-f]{3})$/.exec(trimmed);
  if (shortHex) {
    const [r, g, b] = shortHex[1];
    return [parseInt(r + r, 16), parseInt(g + g, 16), parseInt(b + b, 16), 255];
  }
  const longHex = /^#([0-9a-f]{6})$/.exec(trimmed);
  if (longHex) {
    return [
      parseInt(longHex[1].slice(0, 2), 16),
      parseInt(longHex[1].slice(2, 4), 16),
      parseInt(longHex[1].slice(4, 6), 16),
      255,
    ];
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(trimmed);
  if (rgbMatch) {
    return [
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[1])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[2])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[3])))),
      rgbMatch[4] === undefined ? 255 : Math.max(0, Math.min(255, Math.round(Number(rgbMatch[4]) * 255))),
    ];
  }
  if (trimmed === "white") return [255, 255, 255, 255];
  return [0, 0, 0, 255];
}

class PolyfillImageData {
  constructor(dataOrWidth, widthOrHeight, maybeHeight) {
    if (dataOrWidth instanceof Uint8ClampedArray) {
      this.data = dataOrWidth;
      this.width = widthOrHeight;
      this.height = maybeHeight ?? dataOrWidth.length / (4 * widthOrHeight);
    } else {
      this.width = dataOrWidth;
      this.height = widthOrHeight;
      this.data = new Uint8ClampedArray(this.width * this.height * 4);
    }
  }
}

function createPixelContext(width, height, initialData) {
  let bufWidth = Math.max(1, Math.floor(width));
  let bufHeight = Math.max(1, Math.floor(height));
  let pixels =
    initialData instanceof Uint8ClampedArray
      ? new Uint8ClampedArray(initialData)
      : new Uint8ClampedArray(bufWidth * bufHeight * 4);

  const calls = {
    fillRects: [],
    fillTexts: [],
    saves: 0,
    restores: 0,
  };
  const stack = [];
  const ImageDataCtor = typeof globalThis.ImageData === "function" ? globalThis.ImageData : PolyfillImageData;

  const target = {
    fillStyle: "#000000",
    strokeStyle: "#000000",
    font: "10px sans-serif",
    textAlign: "start",
    textBaseline: "alphabetic",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    miterLimit: 10,
    shadowColor: "rgba(0,0,0,0)",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
    _resize(nextW, nextH) {
      bufWidth = Math.max(1, Math.floor(nextW));
      bufHeight = Math.max(1, Math.floor(nextH));
      pixels = new Uint8ClampedArray(bufWidth * bufHeight * 4);
    },
    _getPixels() {
      return pixels;
    },
    _calls: calls,
    save() {
      calls.saves += 1;
      stack.push({
        fillStyle: target.fillStyle,
        strokeStyle: target.strokeStyle,
        font: target.font,
        textAlign: target.textAlign,
        textBaseline: target.textBaseline,
        globalAlpha: target.globalAlpha,
      });
    },
    restore() {
      calls.restores += 1;
      const saved = stack.pop();
      if (saved) Object.assign(target, saved);
    },
    fillRect(x, y, w, h) {
      calls.fillRects.push({ x, y, w, h, fillStyle: target.fillStyle });
      const [r, g, b, a] = parseCssColor(target.fillStyle);
      const startX = Math.max(0, Math.floor(x));
      const startY = Math.max(0, Math.floor(y));
      const endX = Math.min(bufWidth, Math.ceil(x + w));
      const endY = Math.min(bufHeight, Math.ceil(y + h));
      for (let py = startY; py < endY; py += 1) {
        const row = py * bufWidth * 4;
        for (let px = startX; px < endX; px += 1) {
          const offset = row + px * 4;
          pixels[offset] = r;
          pixels[offset + 1] = g;
          pixels[offset + 2] = b;
          pixels[offset + 3] = a;
        }
      }
    },
    clearRect(x, y, w, h) {
      const startX = Math.max(0, Math.floor(x));
      const startY = Math.max(0, Math.floor(y));
      const endX = Math.min(bufWidth, Math.ceil(x + w));
      const endY = Math.min(bufHeight, Math.ceil(y + h));
      for (let py = startY; py < endY; py += 1) {
        const row = py * bufWidth * 4;
        for (let px = startX; px < endX; px += 1) {
          const offset = row + px * 4;
          pixels[offset] = 0;
          pixels[offset + 1] = 0;
          pixels[offset + 2] = 0;
          pixels[offset + 3] = 0;
        }
      }
    },
    getImageData(sx, sy, sw, sh) {
      const rw = Math.max(1, Math.floor(sw));
      const rh = Math.max(1, Math.floor(sh));
      const out = new Uint8ClampedArray(rw * rh * 4);
      const baseX = Math.floor(sx);
      const baseY = Math.floor(sy);
      for (let y = 0; y < rh; y += 1) {
        const srcY = baseY + y;
        if (srcY < 0 || srcY >= bufHeight) continue;
        for (let x = 0; x < rw; x += 1) {
          const srcX = baseX + x;
          if (srcX < 0 || srcX >= bufWidth) continue;
          const srcOff = (srcY * bufWidth + srcX) * 4;
          const dstOff = (y * rw + x) * 4;
          out[dstOff] = pixels[srcOff];
          out[dstOff + 1] = pixels[srcOff + 1];
          out[dstOff + 2] = pixels[srcOff + 2];
          out[dstOff + 3] = pixels[srcOff + 3];
        }
      }
      return new ImageDataCtor(out, rw, rh);
    },
    putImageData(imageData, dx, dy) {
      const baseX = Math.floor(dx);
      const baseY = Math.floor(dy);
      for (let y = 0; y < imageData.height; y += 1) {
        const dstY = baseY + y;
        if (dstY < 0 || dstY >= bufHeight) continue;
        for (let x = 0; x < imageData.width; x += 1) {
          const dstX = baseX + x;
          if (dstX < 0 || dstX >= bufWidth) continue;
          const srcOff = (y * imageData.width + x) * 4;
          const dstOff = (dstY * bufWidth + dstX) * 4;
          pixels[dstOff] = imageData.data[srcOff];
          pixels[dstOff + 1] = imageData.data[srcOff + 1];
          pixels[dstOff + 2] = imageData.data[srcOff + 2];
          pixels[dstOff + 3] = imageData.data[srcOff + 3];
        }
      }
    },
    createImageData(w, h) {
      return new ImageDataCtor(Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h)));
    },
    measureText(text) {
      const fontSizeMatch = /(\d+(?:\.\d+)?)px/.exec(target.font);
      const fontSize = fontSizeMatch ? Number(fontSizeMatch[1]) : 10;
      return { width: String(text).length * fontSize * 0.6 };
    },
    fillText(text, x, y, maxWidth) {
      calls.fillTexts.push({
        text: String(text),
        x,
        y,
        maxWidth,
        fillStyle: target.fillStyle,
        font: target.font,
        textAlign: target.textAlign,
        textBaseline: target.textBaseline,
      });
    },
    getTransform() {
      return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, is2D: true, isIdentity: true };
    },
    getLineDash() {
      return [];
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    createPattern() {
      return {};
    },
  };

  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      if (typeof prop === "symbol") return undefined;
      return () => undefined;
    },
    set(obj, prop, value) {
      obj[prop] = value;
      return true;
    },
  });
}

function installCanvasPolyfills() {
  const hadOffscreen = Object.prototype.hasOwnProperty.call(globalThis, "OffscreenCanvas");
  const prevOffscreen = globalThis.OffscreenCanvas;
  const hadImageData = Object.prototype.hasOwnProperty.call(globalThis, "ImageData");
  const prevImageData = globalThis.ImageData;

  if (typeof globalThis.ImageData !== "function") {
    globalThis.ImageData = PolyfillImageData;
  }

  if (typeof globalThis.OffscreenCanvas !== "function") {
    class PolyfillOffscreenCanvas {
      constructor(width, height) {
        this._width = Math.max(0, Math.floor(width));
        this._height = Math.max(0, Math.floor(height));
        this._ctx = createPixelContext(Math.max(1, this._width), Math.max(1, this._height));
        this._ctx.canvas = this;
      }
      get width() {
        return this._width;
      }
      set width(value) {
        this._width = Math.max(0, Math.floor(value));
        this._ctx._resize(Math.max(1, this._width), Math.max(1, this._height));
      }
      get height() {
        return this._height;
      }
      set height(value) {
        this._height = Math.max(0, Math.floor(value));
        this._ctx._resize(Math.max(1, this._width), Math.max(1, this._height));
      }
      getContext(type) {
        return type === "2d" ? this._ctx : null;
      }
    }
    globalThis.OffscreenCanvas = PolyfillOffscreenCanvas;
  }

  return () => {
    if (hadOffscreen) globalThis.OffscreenCanvas = prevOffscreen;
    else delete globalThis.OffscreenCanvas;
    if (hadImageData) globalThis.ImageData = prevImageData;
    else delete globalThis.ImageData;
  };
}

function makeToolFile(bytes, name = "document.pdf", mime = "application/pdf") {
  const file = new File([bytes], name, { type: mime });
  return createToolRunFile("pdf-1", file);
}

async function createRealTextPdf({ pages, metadata } = {}) {
  const pdf = await PDFDocument.create();
  if (metadata?.title) pdf.setTitle(metadata.title);
  if (metadata?.author) pdf.setAuthor(metadata.author);
  if (metadata?.subject) pdf.setSubject(metadata.subject);
  if (metadata?.creator) pdf.setCreator(metadata.creator);
  if (metadata?.producer) pdf.setProducer(metadata.producer);

  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const spec of pages) {
    const page = pdf.addPage([spec.width, spec.height]);
    for (const line of spec.lines) {
      page.drawText(line.text, {
        x: line.x,
        y: line.y,
        size: line.size ?? 14,
        font,
        color: rgb(0, 0, 0),
      });
    }
  }
  return pdf.save();
}

function makeRunContext(files, settingsOverrides = {}) {
  const progressEvents = [];
  const artifacts = [];
  const settings = {
    redactions: "[]",
    style: "solid",
    fillColor: "#000000",
    overlayLabel: "",
    dpi: "150",
    flattenScope: "redacted",
    stripMetadata: true,
    ...settingsOverrides,
  };
  const ctx = {
    input: { text: "", files },
    settings,
    signal: new AbortController().signal,
    progress(event) {
      progressEvents.push(event);
    },
    async writeArtifact({ name, mime, source }) {
      const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
      const artifact = {
        id: `artifact-${artifacts.length + 1}`,
        name,
        mime,
        size: bytes.byteLength,
        bytes,
      };
      artifacts.push(artifact);
      return artifact;
    },
  };
  return { ctx, progressEvents, artifacts };
}

// ---------------------------------------------------------------------------
// 1. Coordinate parsing, clamping, serialization & helpers
// ---------------------------------------------------------------------------

describe("plan.ts coordinate clamping, parsing, serialization & helpers", () => {
  test("clampBox enforces [0, 1] bounds, MIN_BOX_SIZE, rounding, and optional fields", () => {
    const clamped = clampBox({
      id: "b1",
      page: 1,
      x: -0.25,
      y: 0.9999,
      width: 0.0001,
      height: 0.5,
      source: "manual",
      matchedText: "secret",
    });

    expect(clamped).toEqual({
      id: "b1",
      page: 1,
      x: 0,
      y: 1 - MIN_BOX_SIZE,
      width: MIN_BOX_SIZE,
      height: MIN_BOX_SIZE,
      source: "manual",
      matchedText: "secret",
    });

    // Overflowing width/height gets clamped to remaining room on page
    const overflowing = clampBox({
      id: "b2",
      page: 2,
      x: 0.8,
      y: 0.7,
      width: 0.9,
      height: 0.9,
    });
    expect(overflowing).toEqual({
      id: "b2",
      page: 2,
      x: 0.8,
      y: 0.7,
      width: 0.2,
      height: 0.3,
    });
    expect("source" in overflowing).toBe(false);
    expect("matchedText" in overflowing).toBe(false);

    // Non-finite numbers and -0 are safely normalized
    const nonFinite = clampBox({
      id: "b3",
      page: 1,
      x: -0,
      y: Number.NaN,
      width: Number.POSITIVE_INFINITY,
      height: Number.NEGATIVE_INFINITY,
    });
    expect(Object.is(nonFinite.x, -0)).toBe(false);
    expect(nonFinite).toEqual({
      id: "b3",
      page: 1,
      x: 0,
      y: 0,
      width: MIN_BOX_SIZE,
      height: MIN_BOX_SIZE,
    });
  });

  test("parseRedactions handles JSON strings, arrays, invalid entries, clamping, 64-char cap, and box limit", () => {
    // Malformed / empty / non-array inputs return [] without throwing
    expect(parseRedactions("")).toEqual([]);
    expect(parseRedactions("   ")).toEqual([]);
    expect(parseRedactions("{not valid json")).toEqual([]);
    expect(parseRedactions('{"page":1}')).toEqual([]);
    expect(parseRedactions(null)).toEqual([]);
    expect(parseRedactions(42)).toEqual([]);

    const longText = "x".repeat(120);
    const mixedInput = [
      null,
      "string",
      [],
      { id: "bad-page-zero", page: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      { id: "bad-page-float", page: 1.5, x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      { id: "zero-width", page: 1, x: 0.1, y: 0.1, width: 0, height: 0.2 },
      { id: "neg-height", page: 1, x: 0.1, y: 0.1, width: 0.2, height: -0.05 },
      { id: "nan-coord", page: 1, x: Number.NaN, y: 0.1, width: 0.2, height: 0.2 },
      {
        id: "  valid-1  ",
        page: 1,
        x: -0.1,
        y: 0.2,
        width: 1.5,
        height: 0.3,
        source: "email",
        matchedText: longText,
      },
      {
        page: 2,
        x: 0.25,
        y: 0.5,
        width: 0.1,
        height: 0.05,
        source: "not-a-valid-source",
        matchedText: "",
      },
    ];

    const parsedFromArray = parseRedactions(mixedInput);
    expect(parsedFromArray).toHaveLength(2);
    expect(parsedFromArray[0]).toEqual({
      id: "valid-1",
      page: 1,
      x: 0,
      y: 0.2,
      width: 1,
      height: 0.3,
      source: "email",
      matchedText: "x".repeat(64),
    });
    expect(parsedFromArray[1].id).toMatch(/^box-2-9-/);
    expect(parsedFromArray[1].page).toBe(2);
    expect("source" in parsedFromArray[1]).toBe(false);
    expect("matchedText" in parsedFromArray[1]).toBe(false);

    // JSON string round-trip via serializeRedactions
    const json = serializeRedactions(parsedFromArray);
    expect(typeof json).toBe("string");
    expect(parseRedactions(json)).toEqual(parsedFromArray);

    // Enforces MAX_REDACTION_BOXES cap
    const huge = Array.from({ length: MAX_REDACTION_BOXES + 150 }, (_, i) => ({
      id: `box-${i}`,
      page: 1,
      x: 0.1,
      y: 0.1,
      width: 0.1,
      height: 0.1,
    }));
    expect(parseRedactions(huge)).toHaveLength(MAX_REDACTION_BOXES);
  });

  test("normalizeStyle, normalizeFlattenScope, normalizeDpi, and normalizeFillColor", () => {
    expect(normalizeStyle("pixelate")).toBe("pixelate");
    expect(normalizeStyle("  PIXELATE ")).toBe("pixelate");
    expect(normalizeStyle("solid")).toBe("solid");
    expect(normalizeStyle("blur")).toBe("solid");
    expect(normalizeStyle(undefined)).toBe("solid");

    expect(normalizeFlattenScope("all")).toBe("all");
    expect(normalizeFlattenScope(" ALL ")).toBe("all");
    expect(normalizeFlattenScope("redacted")).toBe("redacted");
    expect(normalizeFlattenScope("invalid")).toBe("redacted");
    expect(normalizeFlattenScope(null)).toBe("redacted");

    expect(normalizeDpi(150)).toBe(150);
    expect(normalizeDpi("150")).toBe(150);
    expect(normalizeDpi(" 300 ")).toBe(300);
    expect(normalizeDpi(300)).toBe(300);
    expect(normalizeDpi(200)).toBe(200);
    expect(normalizeDpi("600")).toBe(200);
    expect(normalizeDpi("")).toBe(200);
    expect(normalizeDpi(undefined)).toBe(200);

    // 3-digit hex expansion, 6-digit normalization, and fallback
    expect(normalizeFillColor("#abc")).toBe("#aabbcc");
    expect(normalizeFillColor(" #F0A ")).toBe("#ff00aa");
    expect(normalizeFillColor("#1A2b3C")).toBe("#1a2b3c");
    expect(normalizeFillColor("#000000")).toBe("#000000");
    expect(normalizeFillColor("rgb(255,0,0)")).toBe("#000000");
    expect(normalizeFillColor("#12345")).toBe("#000000");
    expect(normalizeFillColor("#gggggg")).toBe("#000000");
    expect(normalizeFillColor(123)).toBe("#000000");
  });

  test("redactSummary computes deduplicated sorted affectedPages and untouchedPages", () => {
    const boxes = [
      { id: "a", page: 4, x: 0.1, y: 0.1, width: 0.1, height: 0.1 },
      { id: "b", page: 2, x: 0.2, y: 0.2, width: 0.1, height: 0.1 },
      { id: "c", page: 4, x: 0.5, y: 0.5, width: 0.1, height: 0.1 },
      { id: "d", page: 99, x: 0.1, y: 0.1, width: 0.1, height: 0.1 }, // out of range
    ];

    expect(redactSummary(boxes, 5)).toEqual({
      boxCount: 4,
      affectedPages: [2, 4],
      untouchedPages: 3,
    });
    expect(redactSummary([], 3)).toEqual({
      boxCount: 0,
      affectedPages: [],
      untouchedPages: 3,
    });
    expect(redactSummary(boxes, 0)).toEqual({
      boxCount: 4,
      affectedPages: [],
      untouchedPages: 0,
    });
  });

  test("repeatBoxAcrossPages clones onto missing pages and skips near-identical existing boxes", () => {
    const template = { id: "hdr", page: 1, x: 0.1, y: 0.05, width: 0.8, height: 0.06, source: "manual" };
    const existing = [
      template,
      // Page 2 already has a near-identical box (within 0.005)
      { id: "p2-near", page: 2, x: 0.103, y: 0.052, width: 0.798, height: 0.061 },
      // Page 3 has a different box elsewhere -> should still receive clone
      { id: "p3-other", page: 3, x: 0.1, y: 0.8, width: 0.3, height: 0.05 },
    ];

    const repeated = repeatBoxAcrossPages(template, 4, existing);
    expect(repeated).toHaveLength(5); // 3 existing + clones for pages 3 and 4
    expect(repeated.filter((b) => b.page === 1)).toHaveLength(1);
    expect(repeated.filter((b) => b.page === 2)).toHaveLength(1);
    expect(repeated.filter((b) => b.page === 3)).toHaveLength(2);
    expect(repeated.filter((b) => b.page === 4)).toHaveLength(1);

    const p4Clone = repeated.find((b) => b.page === 4);
    expect(p4Clone).toMatchObject({
      id: "hdr-p4",
      page: 4,
      x: 0.1,
      y: 0.05,
      width: 0.8,
      height: 0.06,
      source: "manual",
    });
  });

  test("mergeUniqueRedactions deduplicates by >85% IoU or tight tolerance and counts exact additions", () => {
    const existing = [{ id: "e1", page: 1, x: 0.2, y: 0.2, width: 0.3, height: 0.1 }];
    const incoming = [
      // Duplicate by high IoU (> 0.85): shifted by 0.01 on width 0.3 -> IoU ~ 0.935
      { id: "dup-iou", page: 1, x: 0.21, y: 0.2, width: 0.3, height: 0.1 },
      // Duplicate by tolerance (within 0.006 on all bounds)
      { id: "dup-tol", page: 1, x: 0.204, y: 0.204, width: 0.296, height: 0.098 },
      // Distinct box on same page (reusing existing id "e1" -> gets unique id)
      { id: "e1", page: 1, x: 0.6, y: 0.6, width: 0.2, height: 0.1 },
      // Same coords on a different page -> added
      { id: "p2-copy", page: 2, x: 0.2, y: 0.2, width: 0.3, height: 0.1 },
      // Duplicate of an earlier incoming box -> skipped
      { id: "p2-dup", page: 2, x: 0.201, y: 0.2, width: 0.3, height: 0.1 },
      // Invalid page -> skipped
      { id: "bad-page", page: 0, x: 0.1, y: 0.1, width: 0.1, height: 0.1 },
    ];

    const { next, added } = mergeUniqueRedactions(existing, incoming);
    expect(added).toBe(2);
    expect(next).toHaveLength(3);
    expect(next.map((b) => b.id)).toEqual(["e1", "e1-2", "p2-copy"]);
  });

  test("maskPreviewText masks email, card, ssn, phone, iban, and default/search values safely", () => {
    expect(maskPreviewText("alice@example.com", "email")).toBe("a***@example.com");
    expect(maskPreviewText("4532 1488 0343 6467", "card")).toBe("4532 •••• 6467");
    expect(maskPreviewText("123-45-6789", "ssn")).toBe("•••-••-6789");
    expect(maskPreviewText("+1 (415) 555-0199", "phone")).toBe("+• (•••) •••-0199");
    expect(maskPreviewText("DE89 3704 0044 0532 0130 00", "iban")).toBe("DE89 •••• 3000");

    // Default / search masking
    expect(maskPreviewText("short", "search")).toBe("short");
    expect(maskPreviewText("CONFIDENTIAL", "search")).toBe("CON•••IAL");
    expect(maskPreviewText("secret-token-value-1234567890", "manual")).toBe("sec•••345");
    expect(maskPreviewText("   ", "search")).toBe("");
  });
});

// ---------------------------------------------------------------------------
// 2. Pre-run hooks
// ---------------------------------------------------------------------------

describe("hooks.ts pre-run validation and inspection reset", () => {
  const baseSettings = {
    redactions: "[]",
    style: "solid",
    fillColor: "#000000",
    overlayLabel: "",
    dpi: "200",
    flattenScope: "redacted",
    stripMetadata: true,
  };

  test("validate rejects empty, malformed, or invalid-only redactions with readiness.noRedactions", () => {
    for (const redactions of ["", "[]", "{broken", '[{"page":0,"x":0.1,"y":0.1,"width":0.2,"height":0.2}]']) {
      const result = validate({ ...baseSettings, redactions }, []);
      expect(result).toEqual({
        message: expect.any(String),
        messageRef: { key: "readiness.noRedactions" },
      });
    }
  });

  test("validate accepts valid non-empty redaction boxes", () => {
    const valid = serializeRedactions([{ id: "r1", page: 1, x: 0.1, y: 0.1, width: 0.2, height: 0.05 }]);
    expect(validate({ ...baseSettings, redactions: valid }, [])).toBeNull();
  });

  test("onPagesInspected resets redactions to an empty JSON array", () => {
    expect(onPagesInspected([{ pageNumber: 1, pageWidth: 612, pageHeight: 792 }])).toEqual({
      redactions: "[]",
    });
  });
});

// ---------------------------------------------------------------------------
// 3. Text Search & Sub-span Bounding Boxes
// ---------------------------------------------------------------------------

describe("findTextMatches text search & proportional sub-span bounding boxes", () => {
  test("supports case-insensitive, case-sensitive, whole-word, regex, invalid regex, and zero-length regex", () => {
    const pages = [
      {
        pageNumber: 1,
        items: [{ str: "Secret secret secrecy ID-42 ID-999", x: 0.1, y: 0.1, width: 0.8, height: 0.03, hasEOL: true }],
      },
    ];

    expect(findTextMatches(pages, "")).toEqual({ boxes: [], matchCount: 0 });
    expect(findTextMatches(pages, "   ")).toEqual({ boxes: [], matchCount: 0 });

    // Case-insensitive default matches "Secret" and "secret" (not "secrecy")
    const ci = findTextMatches(pages, "secret");
    expect(ci.error).toBeUndefined();
    expect(ci.matchCount).toBe(2);
    expect(ci.boxes).toHaveLength(2);
    expect(ci.boxes.every((b) => b.source === "search" && b.page === 1)).toBe(true);

    // Case-sensitive matches only "Secret"
    const cs = findTextMatches(pages, "Secret", { caseSensitive: true });
    expect(cs.matchCount).toBe(1);

    // Whole-word: "sec" should match 0 times, while without wholeWord it matches 3 times
    expect(findTextMatches(pages, "sec").matchCount).toBe(3);
    expect(findTextMatches(pages, "sec", { wholeWord: true }).matchCount).toBe(0);
    expect(findTextMatches(pages, "secret", { wholeWord: true }).matchCount).toBe(2);

    // Regex match
    const rx = findTextMatches(pages, "ID-\\d+", { regex: true });
    expect(rx.error).toBeUndefined();
    expect(rx.matchCount).toBe(2);
    expect(rx.boxes).toHaveLength(2);

    // Invalid regex returns error without throwing
    const invalid = findTextMatches(pages, "[unclosed(", { regex: true });
    expect(invalid.boxes).toEqual([]);
    expect(invalid.matchCount).toBe(0);
    expect(invalid.error).toBeTruthy();

    // Zero-length regex does not hang
    const zeroLen = findTextMatches(pages, "a*", { regex: true });
    expect(zeroLen.error).toBeUndefined();
    expect(zeroLen.matchCount).toBe(0);
    expect(zeroLen.boxes).toEqual([]);
  });

  test("interpolates sub-span geometry strictly inside a single text item", () => {
    const text = "Public SECRET value";
    const item = { str: text, x: 0.1, y: 0.2, width: 0.5, height: 0.03, hasEOL: true };
    const result = findTextMatches([{ pageNumber: 1, items: [item] }], "SECRET", { caseSensitive: true });

    expect(result.matchCount).toBe(1);
    expect(result.boxes).toHaveLength(1);
    const [box] = result.boxes;

    // Strictly narrower than the full item and positioned strictly inside [item.x, item.x + item.width]
    expect(box.x).toBeGreaterThan(item.x + 0.1);
    expect(box.x + box.width).toBeLessThan(item.x + item.width - 0.1);
    expect(box.width).toBeLessThan(item.width * 0.5);
    expect(box.width).toBeGreaterThan(item.width * 0.2);
  });

  test("merges spans on the same visual line and splits multi-line matches into one box per line", () => {
    const pages = [
      {
        pageNumber: 1,
        items: [
          // Line 1: two adjacent items on the same baseline
          { str: "Confidential", x: 0.1, y: 0.2, width: 0.2, height: 0.025, hasEOL: false },
          { str: "Project", x: 0.32, y: 0.2, width: 0.14, height: 0.025, hasEOL: true },
          // Line 2: next visual line
          { str: "Apollo", x: 0.1, y: 0.25, width: 0.12, height: 0.025, hasEOL: true },
        ],
      },
    ];

    const result = findTextMatches(pages, "Confidential Project\\nApollo", { regex: true });
    expect(result.matchCount).toBe(1);
    // Line 1 ("Confidential" + "Project") merged into 1 box; Line 2 ("Apollo") is a 2nd box
    expect(result.boxes).toHaveLength(2);
    const [line1Box, line2Box] = result.boxes;

    // Line 1 box covers both "Confidential" (x=0.1) and "Project" (right=0.46)
    expect(line1Box.x).toBeLessThanOrEqual(0.1);
    expect(line1Box.x + line1Box.width).toBeGreaterThanOrEqual(0.46);
    expect(line1Box.y).toBeLessThanOrEqual(0.2);
    expect(line1Box.y + line1Box.height).toBeGreaterThanOrEqual(0.225);

    // Line 2 box covers only "Apollo" (x=0.1, right=0.22) on the second visual line
    expect(line2Box.x).toBeLessThanOrEqual(0.1);
    expect(line2Box.x + line2Box.width).toBeGreaterThanOrEqual(0.22);
    expect(line2Box.x + line2Box.width).toBeLessThan(0.3);
    expect(line2Box.y).toBeGreaterThan(line1Box.y + line1Box.height);
    expect(line2Box.y).toBeLessThanOrEqual(0.25);
  });

  test("handles kerning-split words/IPs/emails and Unicode ligatures without bogus spaces", () => {
    const pages = [
      {
        pageNumber: 1,
        items: [
          // Kerning-split word ("Fy" + "nd") with a 0.0025 gap (< 0.004)
          { str: "Fy", x: 0.1, y: 0.1, width: 0.025, height: 0.02, hasEOL: false },
          { str: "nd", x: 0.1275, y: 0.1, width: 0.025, height: 0.02, hasEOL: true },
          // Ligature fi (\ufb01) in "Conﬁdential"
          { str: "Con\ufb01dential", x: 0.1, y: 0.2, width: 0.14, height: 0.02, hasEOL: true },
          // Split IP address with slight kerning gaps around dots
          { str: "10.", x: 0.1, y: 0.3, width: 0.03, height: 0.02, hasEOL: false },
          { str: "0.", x: 0.134, y: 0.3, width: 0.02, height: 0.02, hasEOL: false },
          { str: "1.5", x: 0.158, y: 0.3, width: 0.03, height: 0.02, hasEOL: true },
          // Split email around @ and .
          { str: "sec@", x: 0.1, y: 0.4, width: 0.04, height: 0.02, hasEOL: false },
          { str: "acme.io", x: 0.144, y: 0.4, width: 0.08, height: 0.02, hasEOL: true },
        ],
      },
    ];

    expect(findTextMatches(pages, "Fynd").matchCount).toBe(1);
    expect(findTextMatches(pages, "Confidential").matchCount).toBe(1);
    const pii = detectPiiMatches(pages, ["ip", "email"]);
    expect(pii.counts.ip).toBe(1);
    expect(pii.counts.email).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 4. PII Auto-Detection
// ---------------------------------------------------------------------------

describe("detectPiiMatches checksum-verified PII detection & priority deduplication", () => {
  function pageWithLines(lines) {
    return [
      {
        pageNumber: 1,
        items: lines.map((str, idx) => ({
          str,
          x: 0.1,
          y: 0.05 + idx * 0.05,
          width: 0.8,
          height: 0.025,
          hasEOL: true,
        })),
      },
    ];
  }

  test("detects valid emails, phones, SSNs, Luhn-valid Visa/Mastercard, IPv4, and mod-97 IBANs", () => {
    const pages = pageWithLines([
      "Email: alice.smith+ops@example.com",
      "Phone: +1 (415) 555-0199",
      "SSN: 123-45-6789",
      "Visa: 4532 0151 1283 0366",
      "Mastercard: 5425-2334-3010-9903",
      "IPv4: 192.168.1.42",
      "IBAN: DE89 3704 0044 0532 0130 00",
    ]);

    const { boxes, counts } = detectPiiMatches(pages, PII_CATEGORIES);
    expect(counts).toEqual({
      email: 1,
      phone: 1,
      ssn: 1,
      card: 2,
      ip: 1,
      iban: 1,
    });
    expect(boxes).toHaveLength(7);

    const bySource = Object.fromEntries(PII_CATEGORIES.map((c) => [c, boxes.filter((b) => b.source === c)]));
    expect(bySource.email[0].matchedText).toBe("a***@example.com");
    expect(bySource.phone[0].matchedText).toBe("+• (•••) •••-0199");
    expect(bySource.ssn[0].matchedText).toBe("•••-••-6789");
    expect(bySource.card.map((b) => b.matchedText)).toEqual(["4532 •••• 0366", "5425 •••• 9903"]);
    expect(bySource.iban[0].matchedText).toBe("DE89 •••• 3000");
  });

  test("rejects Luhn-invalid cards, invalid IBAN checksums, invalid IPv4 octets, and ISO dates as phones", () => {
    const pages = pageWithLines([
      "Bad card: 4532 0151 1283 0367", // last digit off -> Luhn fails
      "Bad IBAN DE: DE89 3704 0044 0532 0130 02", // mod-97 != 1
      "Bad IBAN GB: GB82 WEST 1234 5698 7654 33", // mod-97 != 1
      "Bad IPv4: 256.10.0.1 and 192.168.1.999 and 1.2.3.4.5",
      "ISO date: 2026-12-11",
      "Invalid SSN area 000: 000-12-3456",
      "Invalid SSN area 666: 666-12-3456",
      "Invalid SSN area 9xx: 912-34-5678",
      "Invalid SSN group 00: 123-00-6789",
      "Invalid SSN serial 0000: 123-45-0000",
      "Bad email: alice..bob@example.com",
    ]);

    const { boxes, counts } = detectPiiMatches(pages, PII_CATEGORIES);
    expect(counts).toEqual({
      email: 0,
      phone: 0,
      ssn: 0,
      card: 0,
      ip: 0,
      iban: 0,
    });
    expect(boxes).toEqual([]);
  });

  test("applies priority deduplication so a card number is not also flagged as a phone number", () => {
    const pages = pageWithLines(["Card: 4532-0151-1283-0366", "Spaced Card: 5425 2334 3010 9903"]);

    const { boxes, counts } = detectPiiMatches(pages, ["phone", "card"]);
    expect(counts.card).toBe(2);
    expect(counts.phone).toBe(0);
    expect(boxes.every((b) => b.source === "card")).toBe(true);

    // Empty category list produces zero results
    expect(detectPiiMatches(pages, [])).toEqual({
      boxes: [],
      counts: { email: 0, phone: 0, ssn: 0, card: 0, ip: 0, iban: 0 },
    });
  });
});

// ---------------------------------------------------------------------------
// 5. Worker Protocol & Real pdfjs-dist Text Extraction
// ---------------------------------------------------------------------------

describe("workerProtocol.ts inspect-text messages & real pdfjs-dist extraction", () => {
  test("createToolTextRequest, isToolWorkerMessage, isToolWorkerResponse, and reduceWorkerJobState", () => {
    const allPagesReq = createToolTextRequest({ jobId: "  job-1  " });
    expect(allPagesReq).toEqual({ type: "inspect-text", jobId: "job-1" });
    expect(isToolWorkerMessage(allPagesReq)).toBe(true);

    const subsetReq = createToolTextRequest({ jobId: "job-2", pageNumbers: [2, 1, 2] });
    expect(subsetReq).toEqual({ type: "inspect-text", jobId: "job-2", pageNumbers: [2, 1] });
    expect(isToolWorkerMessage(subsetReq)).toBe(true);

    expect(() => createToolTextRequest({ jobId: "   " })).toThrow(TypeError);
    expect(() => createToolTextRequest({ jobId: "job-1", pageNumbers: [0] })).toThrow(RangeError);
    expect(() => createToolTextRequest({ jobId: "job-1", pageNumbers: [1.5] })).toThrow(RangeError);

    // Malformed messages rejected
    expect(isToolWorkerMessage({ type: "inspect-text", jobId: "job-1", pageNumbers: [1, 1] })).toBe(false);
    expect(isToolWorkerMessage({ type: "inspect-text", jobId: "job-1", pageNumbers: [-1] })).toBe(false);
    expect(isToolWorkerMessage({ type: "inspect-text", jobId: "job-1", pageNumbers: "1" })).toBe(false);
    expect(isToolWorkerMessage({ type: "inspect-text", jobId: "" })).toBe(false);

    // Responses validated
    const validResponse = {
      type: "inspect-text-result",
      jobId: "job-1",
      pages: [
        {
          pageNumber: 1,
          items: [{ str: "Hello", x: 0.1, y: 0.2, width: 0.15, height: 0.03, hasEOL: true }],
        },
      ],
    };
    expect(isToolWorkerResponse(validResponse)).toBe(true);
    expect(
      isToolWorkerResponse({
        type: "inspect-text-result",
        jobId: "job-1",
        pages: [{ pageNumber: 0, items: [] }],
      }),
    ).toBe(false);
    expect(
      isToolWorkerResponse({
        type: "inspect-text-result",
        jobId: "job-1",
        pages: [{ pageNumber: 1, items: [{ str: "x", x: Number.NaN, y: 0, width: 0.1, height: 0.1, hasEOL: false }] }],
      }),
    ).toBe(false);

    // Reducer preserves inspected state when inspect-text-result arrives
    let state = beginWorkerJob(createToolJobState(), "job-1");
    state = reduceWorkerJobState(state, {
      type: "inspected",
      jobId: "job-1",
      pageCount: 2,
      previews: [
        { pageNumber: 1, pageWidth: 400, pageHeight: 600 },
        { pageNumber: 2, pageWidth: 400, pageHeight: 600 },
      ],
    });
    const afterText = reduceWorkerJobState(state, validResponse);
    expect(afterText).toBe(state);
    expect(afterText.status).toBe("completed");
    expect(afterText.pageCount).toBe(2);

    // Stale jobId is also ignored
    const afterStale = reduceWorkerJobState(state, { ...validResponse, jobId: "other-job" });
    expect(afterStale).toBe(state);
  });

  test("extracts normalized text coordinates from a real 2-page PDF and detects PII on page 1", async () => {
    const bytes = await createRealTextPdf({
      pages: [
        {
          width: 500,
          height: 700,
          lines: [
            { text: "Contact alice@example.com", x: 50, y: 620 },
            { text: "SSN 123-45-6789", x: 50, y: 580 },
          ],
        },
        {
          width: 500,
          height: 700,
          lines: [{ text: "Keep this vector page", x: 50, y: 620 }],
        },
      ],
    });

    const session = await openPdfInspectionSession(
      makeToolFile(bytes, "pii-sample.pdf"),
      180,
      new AbortController().signal,
    );
    try {
      expect(session.pageCount).toBe(2);

      const extracted = await session.extractText();
      expect(extracted).toHaveLength(2);
      expect(extracted[0].pageNumber).toBe(1);
      expect(extracted[1].pageNumber).toBe(2);
      expect(extracted[0].items.length).toBeGreaterThan(0);
      expect(extracted[1].items.length).toBeGreaterThan(0);

      for (const page of extracted) {
        for (const item of page.items) {
          expect(item.x).toBeGreaterThanOrEqual(0);
          expect(item.x).toBeLessThanOrEqual(1);
          expect(item.y).toBeGreaterThanOrEqual(0);
          expect(item.y).toBeLessThanOrEqual(1);
          expect(item.width).toBeGreaterThanOrEqual(0);
          expect(item.height).toBeGreaterThanOrEqual(0);
          expect(item.x + item.width).toBeLessThanOrEqual(1.000001);
          expect(item.y + item.height).toBeLessThanOrEqual(1.000001);
        }
      }

      // Run real PII detection on the real pdfjs-dist output
      const pii = detectPiiMatches(extracted, PII_CATEGORIES);
      expect(pii.counts.email).toBe(1);
      expect(pii.counts.ssn).toBe(1);
      expect(pii.boxes).toHaveLength(2);
      expect(pii.boxes.every((box) => box.page === 1)).toBe(true);
      expect(pii.boxes.find((b) => b.source === "email")?.matchedText).toBe("a***@example.com");
      expect(pii.boxes.find((b) => b.source === "ssn")?.matchedText).toBe("•••-••-6789");

      // Subset extraction and invalid page error
      const page2Only = await session.extractText([2]);
      expect(page2Only).toHaveLength(1);
      expect(page2Only[0].pageNumber).toBe(2);
      expect(findTextMatches(page2Only, "vector").matchCount).toBe(1);

      await expect(session.extractText([3])).rejects.toMatchObject({ code: "invalid-page-selection" });
    } finally {
      await session.close();
    }
  }, 30000);
});

// ---------------------------------------------------------------------------
// 6. Permanent Burn-in Worker Execution
// ---------------------------------------------------------------------------

describe("run.worker.ts burnRedactionsOntoCanvas and end-to-end PDF redaction", () => {
  let restorePolyfills = null;

  beforeAll(async () => {
    const wasmBytes = await readFile(new URL(import.meta.resolve("@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm")));
    await initJpeg(await WebAssembly.compile(wasmBytes));
  });

  afterEach(() => {
    if (restorePolyfills) {
      restorePolyfills();
      restorePolyfills = null;
    }
  });

  test("burnRedactionsOntoCanvas solid mode fills exact pixel rect, chooses contrasting label color, and skips tiny boxes", () => {
    // Dark fill -> white contrasting label
    const darkCtx = createPixelContext(200, 100);
    burnRedactionsOntoCanvas(
      darkCtx,
      200,
      100,
      [
        { id: "main", page: 1, x: 0.1, y: 0.2, width: 0.5, height: 0.3 }, // px=20, py=20, pw=100, ph=30
        { id: "tiny", page: 1, x: 0.8, y: 0.8, width: 0.05, height: 0.08 }, // pw=10 < 24, ph=8 < 12 -> no label
      ],
      { style: "solid", fillColor: "#000000", overlayLabel: "REDACTED" },
    );

    expect(darkCtx._calls.fillRects).toEqual([
      { x: 20, y: 20, w: 100, h: 30, fillStyle: "#000000" },
      { x: 160, y: 80, w: 10, h: 8, fillStyle: "#000000" },
    ]);
    expect(darkCtx._calls.fillTexts).toHaveLength(1);
    expect(darkCtx._calls.fillTexts[0]).toMatchObject({
      text: "REDACTED",
      x: 70,
      y: 35,
      fillStyle: "#ffffff",
      textAlign: "center",
      textBaseline: "middle",
    });
    expect(darkCtx._calls.saves).toBe(2);
    expect(darkCtx._calls.restores).toBe(2);

    // Light fill -> dark contrasting label
    const lightCtx = createPixelContext(200, 100);
    burnRedactionsOntoCanvas(
      lightCtx,
      200,
      100,
      [{ id: "light", page: 1, x: 0.25, y: 0.25, width: 0.5, height: 0.5 }],
      { style: "solid", fillColor: "#fff", overlayLabel: "CONFIDENTIAL" },
    );
    expect(lightCtx._calls.fillRects[0]).toEqual({ x: 50, y: 25, w: 100, h: 50, fillStyle: "#ffffff" });
    expect(lightCtx._calls.fillTexts).toHaveLength(1);
    expect(lightCtx._calls.fillTexts[0].fillStyle).toBe("#111214");
  });

  test("burnRedactionsOntoCanvas pixelate mode destroys distinct RGB pixels into averaged mosaic blocks", () => {
    const width = 40;
    const height = 40;
    const initial = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const off = (y * width + x) * 4;
        if (x >= 8 && x < 32 && y >= 8 && y < 32) {
          // Alternating bright red and bright blue checkerboard inside target box
          const isRed = (x + y) % 2 === 0;
          initial[off] = isRed ? 255 : 0;
          initial[off + 1] = 0;
          initial[off + 2] = isRed ? 0 : 255;
          initial[off + 3] = 255;
        } else {
          // Pure green outside the redaction box
          initial[off] = 0;
          initial[off + 1] = 255;
          initial[off + 2] = 0;
          initial[off + 3] = 255;
        }
      }
    }

    const ctx = createPixelContext(width, height, initial);
    burnRedactionsOntoCanvas(
      ctx,
      width,
      height,
      [{ id: "pix", page: 1, x: 0.2, y: 0.2, width: 0.6, height: 0.6 }], // px=8, py=8, pw=24, ph=24
      { style: "pixelate", fillColor: "#000000" },
    );

    const after = ctx._getPixels();

    // Every pixel inside the first 8x8 tile (8..15, 8..15) is now uniform ~128,0,128 (neither pure red nor pure blue)
    for (let y = 8; y < 16; y += 1) {
      for (let x = 8; x < 16; x += 1) {
        const off = (y * width + x) * 4;
        expect(after[off]).toBe(128);
        expect(after[off + 1]).toBe(0);
        expect(after[off + 2]).toBe(128);
        expect(after[off + 3]).toBe(255);
      }
    }

    // Pixels outside the box remain untouched green
    const outsideOff = (2 * width + 2) * 4;
    expect([after[outsideOff], after[outsideOff + 1], after[outsideOff + 2], after[outsideOff + 3]]).toEqual([
      0, 255, 0, 255,
    ]);
  });

  test("run() in hybrid mode destroys text on redacted page 1, preserves vector text on page 2, and strips metadata", async () => {
    restorePolyfills = installCanvasPolyfills();

    const sourceBytes = await createRealTextPdf({
      metadata: {
        title: "Secret Deal",
        author: "Alice",
        subject: "Merger Terms",
        creator: "CanopySuite",
        producer: "CanopyProducer",
      },
      pages: [
        { width: 400, height: 600, lines: [{ text: "TOP SECRET", x: 50, y: 500 }] },
        { width: 500, height: 700, lines: [{ text: "Public page 2", x: 50, y: 600 }] },
      ],
    });

    const boxJson = serializeRedactions([{ id: "b1", page: 1, x: 0.1, y: 0.1, width: 0.5, height: 0.15 }]);
    const { ctx, progressEvents, artifacts } = makeRunContext([makeToolFile(sourceBytes, "deal.pdf")], {
      redactions: boxJson,
      style: "solid",
      fillColor: "#000000",
      overlayLabel: "REDACTED",
      dpi: "150",
      flattenScope: "redacted",
      stripMetadata: true,
    });

    const result = await run(ctx);
    expect(result.render).toBe("files");
    expect(result.files).toHaveLength(1);
    expect(result.files[0].name).toBe("deal-redacted.pdf");
    expect(result.files[0].mime).toBe("application/pdf");
    expect(result.inputBytes).toBe(sourceBytes.byteLength);
    expect(result.outputBytes).toBeGreaterThan(0);
    expect(progressEvents.length).toBeGreaterThan(0);

    const outBytes = artifacts[0].bytes;
    const reloaded = await PDFDocument.load(outBytes, { updateMetadata: false });
    expect(reloaded.getPageCount()).toBe(2);
    expect(reloaded.getPage(0).getSize()).toEqual({ width: 400, height: 600 });
    expect(reloaded.getPage(1).getSize()).toEqual({ width: 500, height: 700 });

    // Metadata stripped
    expect(reloaded.getTitle() ?? "").toBe("");
    expect(reloaded.getAuthor() ?? "").toBe("");
    expect(reloaded.getSubject() ?? "").toBe("");
    expect(reloaded.getCreator() ?? "").toBe("");
    expect(reloaded.getProducer() ?? "").toBe("");

    // Verify extracted text layer via real pdfjs-dist
    const session = await openPdfInspectionSession(
      makeToolFile(outBytes, "deal-redacted.pdf"),
      180,
      new AbortController().signal,
    );
    try {
      const extracted = await session.extractText();
      expect(extracted).toHaveLength(2);
      // Page 1 text layer is completely destroyed
      expect(extracted[0].items).toEqual([]);
      // Page 2 still retains selectable vector text
      const page2Text = extracted[1].items.map((item) => item.str).join(" ");
      expect(page2Text).toContain("Public page 2");
    } finally {
      await session.close();
    }
  }, 30000);

  test("run() in full flatten mode destroys text on all pages", async () => {
    restorePolyfills = installCanvasPolyfills();

    const sourceBytes = await createRealTextPdf({
      pages: [
        { width: 400, height: 600, lines: [{ text: "TOP SECRET", x: 50, y: 500 }] },
        { width: 500, height: 700, lines: [{ text: "Public page 2", x: 50, y: 600 }] },
      ],
    });

    const boxJson = serializeRedactions([{ id: "b1", page: 1, x: 0.1, y: 0.1, width: 0.4, height: 0.1 }]);
    const { ctx, artifacts } = makeRunContext([makeToolFile(sourceBytes, "all-flatten.pdf")], {
      redactions: boxJson,
      style: "pixelate",
      dpi: "150",
      flattenScope: "all",
      stripMetadata: true,
    });

    await run(ctx);
    const outBytes = artifacts[0].bytes;
    const reloaded = await PDFDocument.load(outBytes, { updateMetadata: false });
    expect(reloaded.getPageCount()).toBe(2);

    const session = await openPdfInspectionSession(
      makeToolFile(outBytes, "all-flatten-redacted.pdf"),
      180,
      new AbortController().signal,
    );
    try {
      const extracted = await session.extractText();
      expect(extracted).toHaveLength(2);
      expect(extracted[0].items).toEqual([]);
      expect(extracted[1].items).toEqual([]);
    } finally {
      await session.close();
    }
  }, 30000);

  test("run() with stripMetadata: false preserves original Title and Author", async () => {
    restorePolyfills = installCanvasPolyfills();

    const sourceBytes = await createRealTextPdf({
      metadata: {
        title: "Secret Deal",
        author: "Alice",
        subject: "Board Memo",
        creator: "CanopySuite",
      },
      pages: [{ width: 400, height: 600, lines: [{ text: "TOP SECRET", x: 50, y: 500 }] }],
    });

    const boxJson = serializeRedactions([{ id: "b1", page: 1, x: 0.1, y: 0.1, width: 0.4, height: 0.1 }]);
    const { ctx, artifacts } = makeRunContext([makeToolFile(sourceBytes, "keep-meta.pdf")], {
      redactions: boxJson,
      dpi: "150",
      flattenScope: "redacted",
      stripMetadata: false,
    });

    await run(ctx);
    const reloaded = await PDFDocument.load(artifacts[0].bytes, { updateMetadata: false });
    expect(reloaded.getTitle()).toBe("Secret Deal");
    expect(reloaded.getAuthor()).toBe("Alice");
    expect(reloaded.getSubject()).toBe("Board Memo");
    expect(reloaded.getCreator()).toBe("CanopySuite");
  }, 30000);

  test("run() rejects missing file, empty redactions, out-of-range page, and malformed non-PDF bytes", async () => {
    // Missing file
    const { ctx: noFileCtx } = makeRunContext([]);
    await expect(run(noFileCtx)).rejects.toMatchObject({ code: "no-files" });

    // Real 2-page PDF for remaining checks
    const validBytes = await createRealTextPdf({
      pages: [
        { width: 300, height: 400, lines: [{ text: "Page 1", x: 20, y: 350 }] },
        { width: 300, height: 400, lines: [{ text: "Page 2", x: 20, y: 350 }] },
      ],
    });

    // Empty redactions
    const { ctx: emptyCtx } = makeRunContext([makeToolFile(validBytes)], { redactions: "[]" });
    await expect(run(emptyCtx)).rejects.toMatchObject({ code: "no-redactions" });

    // Out-of-range page
    const outOfRange = serializeRedactions([{ id: "oob", page: 3, x: 0.1, y: 0.1, width: 0.2, height: 0.1 }]);
    const { ctx: oobCtx } = makeRunContext([makeToolFile(validBytes)], { redactions: outOfRange });
    await expect(run(oobCtx)).rejects.toMatchObject({ code: "invalid-redaction-page" });

    // Malformed non-PDF bytes (fails PDF signature validation)
    const notPdfBytes = new TextEncoder().encode("Hello, this is definitely not a PDF document.");
    const validBox = serializeRedactions([{ id: "b1", page: 1, x: 0.1, y: 0.1, width: 0.2, height: 0.1 }]);
    const { ctx: nonPdfCtx } = makeRunContext([makeToolFile(notPdfBytes, "fake.pdf")], { redactions: validBox });
    await expect(run(nonPdfCtx)).rejects.toSatisfy(
      (error) => error instanceof ToolError && error.code === "invalid-signature",
    );

    // Corrupt PDF structure (passes magic bytes but fails pdf-lib parsing -> malformed-pdf)
    const corruptPdfBytes = new TextEncoder().encode("%PDF-x.y\nnot-a-valid-pdf-stream");
    const { ctx: corruptCtx } = makeRunContext([makeToolFile(corruptPdfBytes, "corrupt.pdf")], {
      redactions: validBox,
    });
    await expect(run(corruptCtx)).rejects.toMatchObject({ code: "malformed-pdf" });
  });
});

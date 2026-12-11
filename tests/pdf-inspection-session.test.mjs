import { expect, test } from "vitest";
import { PDFDocument } from "pdf-lib";

import { encodeCanvas, openPdfInspectionSession } from "../lib/tool-framework/media/pdfRender.ts";
import { selectNextThumbnailBatch } from "../lib/tool-framework/useToolRun.ts";

async function twoPagePdf() {
  const pdf = await PDFDocument.create();
  pdf.addPage([300, 400]);
  pdf.addPage([500, 600]);
  return pdf.save();
}

test("PDF inspection keeps a range-backed session and returns geometry before raster work", async () => {
  const source = new File([await twoPagePdf()], "two-pages.pdf", {
    type: "application/pdf",
  });
  const slice = source.slice.bind(source);
  let sliceCalls = 0;
  Object.defineProperties(source, {
    arrayBuffer: {
      value() {
        throw new Error("inspection must not read the complete File");
      },
    },
    slice: {
      value(begin, end, contentType) {
        sliceCalls += 1;
        return slice(begin, end, contentType);
      },
    },
  });

  const session = await openPdfInspectionSession(
    {
      id: "pdf-1",
      name: source.name,
      mime: source.type,
      size: source.size,
      source,
    },
    180,
    new AbortController().signal,
  );

  expect(session.pageCount).toBe(2);
  expect(session.pages).toEqual([
    { pageNumber: 1, pageWidth: 300, pageHeight: 400 },
    { pageNumber: 2, pageWidth: 500, pageHeight: 600 },
  ]);
  expect(sliceCalls > 0, "PDF.js should request bounded File slices").toBeTruthy();
  await expect(session.renderThumbnails([3])).rejects.toSatisfy((error) => error?.code === "invalid-page-selection");
  await session.close();
  await session.close();
}, 30000);

test("batched PDF inspection preserves exact page order across multi-batch documents", async () => {
  const pdf = await PDFDocument.create();
  for (let i = 1; i <= 55; i += 1) {
    pdf.addPage([300 + i, 400 + i]);
  }
  const source = new File([await pdf.save()], "fifty-five-pages.pdf", { type: "application/pdf" });
  const session = await openPdfInspectionSession(
    { id: "pdf-55", name: source.name, mime: source.type, size: source.size, source },
    180,
    new AbortController().signal,
  );
  try {
    expect(session.pageCount).toBe(55);
    expect(session.pages.length).toBe(55);
    expect(session.pages[0]).toEqual({ pageNumber: 1, pageWidth: 301, pageHeight: 401 });
    expect(session.pages[24]).toEqual({ pageNumber: 25, pageWidth: 325, pageHeight: 425 });
    expect(session.pages[54]).toEqual({ pageNumber: 55, pageWidth: 355, pageHeight: 455 });
  } finally {
    await session.close();
  }
}, 30000);

test("selectNextThumbnailBatch prioritizes most recently requested pages and bounds batch size", () => {
  const pending = new Map([
    [1, 1024],
    [2, 1024],
    [3, 1024],
    [120, 1024],
    [121, 1024],
    [122, 1024],
    [123, 1024],
  ]);

  const first = selectNextThumbnailBatch(pending, 4);
  expect(first).toEqual({ pageNumbers: [121, 122, 123], renderWidth: 1024 });
  expect(pending.has(120)).toBe(true);
  expect(pending.has(123)).toBe(false);

  const second = selectNextThumbnailBatch(pending, 4);
  expect(second).toEqual({ pageNumbers: [2, 3, 120], renderWidth: 1024 });
});

test("encodeCanvas prefers native convertToBlob without getImageData readback", async () => {
  const expected = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  let getContextCalled = false;
  let convertOptions = null;
  const fakeCanvas = {
    width: 640,
    height: 480,
    getContext() {
      getContextCalled = true;
      throw new Error("should not call getContext/getImageData when convertToBlob succeeds");
    },
    async convertToBlob(options) {
      convertOptions = options;
      return new Blob([expected], { type: options.type });
    },
  };

  const buffer = await encodeCanvas(fakeCanvas, "jpg", 0.86);
  expect(getContextCalled).toBe(false);
  expect(convertOptions).toEqual({ type: "image/jpeg", quality: 0.86 });
  expect(Array.from(new Uint8Array(buffer))).toEqual([0xff, 0xd8, 0xff, 0xd9]);
});

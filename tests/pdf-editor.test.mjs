import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { PDFDocument, StandardFonts, degrees } from "pdf-lib";

import { openPdfInspectionSession } from "../lib/tool-framework/media/pdfRender.ts";
import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import { createToolRunFile } from "../lib/tool-framework/workerProtocol.ts";
import { onPagesInspected, validate } from "../tools/pdf-editor/hooks.ts";
import { applyEditsToPdfBytes, createSampleFormPdf, inspectPdfFormFields } from "../tools/pdf-editor/pdfForms.ts";
import {
  autoDetectTableRegion,
  clampAnnotation,
  cleanEmptyRowsAndCols,
  countModifiedFormFields,
  extractTableFromTextItems,
  parseAnnotations,
  parseFormValues,
  pdfPointToViewportPoint,
  pdfRectToViewportRect,
  serializeAnnotations,
  serializeFormValues,
  tableToCsv,
  tableToJson,
  tableToMarkdown,
  translateAnnotation,
  viewportPointToPdfPoint,
  viewportRectToPdfRect,
} from "../tools/pdf-editor/plan.ts";
import run from "../tools/pdf-editor/run.worker.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function makePdfFile(bytes, name = "document.pdf") {
  return new File([bytes], name, { type: "application/pdf" });
}

describe("PDF Editor migration spec & UI hygiene", () => {
  test("migration spec passes parseToolSpec and avoids internal library jargon", async () => {
    const raw = await readFile(
      path.join(ROOT, "tools/pdf-editor/migrations/20261215_01_create_pdf_editor.json"),
      "utf8",
    );
    const migration = JSON.parse(raw);
    expect(migration.version).toBe(1);
    expect(migration.tool_id).toBe("pdf.pdf-editor");
    expect(migration.operations).toHaveLength(1);

    const spec = migration.operations[0].data.spec;
    const parsed = parseToolSpec(spec);
    expect(parsed.ok, parsed.ok ? "" : parsed.issues.join("; ")).toBe(true);
    expect(spec.name).toBe("PDF Editor");
    expect(spec.slug).toBe("pdf-editor");
    expect(spec.app).toBe("pdf");
    expect(spec.description).toBe("Fill PDF forms, highlight & annotate pages, and extract tables to CSV/JSON.");

    // Ensure no internal library names leak into user-facing migration copy
    const userFacingBlob = JSON.stringify({
      name: spec.name,
      description: spec.description,
      labels: spec.labels,
      messages: spec.messages,
      content: spec.content,
    });
    expect(userFacingBlob).not.toMatch(/\b(pdf-lib|pdfjs|pdf\.js|wasm|acroform)\b/i);
  });

  test("icon.svg exists and UI modules follow Canopy component hygiene", async () => {
    const icon = await readFile(path.join(ROOT, "tools/pdf-editor/icon.svg"), "utf8");
    expect(icon).toContain("<svg");
    expect(icon).toContain("linearGradient");

    for (const file of ["workspace.tsx", "EditorOverlay.tsx", "TableExtractorPanel.tsx"]) {
      const source = await readFile(path.join(ROOT, "tools/pdf-editor", file), "utf8");
      expect(source, `${file} must not use raw <select>`).not.toMatch(/<select[\s>]/);
      expect(source, `${file} must not use Tailwind dark: classes`).not.toMatch(/\bdark:/);
      expect(source, `${file} must not use native HTML title tooltips`).not.toMatch(
        /<(?:button|a|div|span|input|textarea|svg|img|label|td|th)\b[^>]*\btitle=/,
      );
      expect(source, `${file} must not use rounded-full icon buttons`).not.toMatch(/rounded-full/);
      expect(source, `${file} must not expose internal library jargon`).not.toMatch(
        /\b(pdf-lib|pdfjs|wasm|AcroForm)\b/,
      );
    }
  });
});

describe("PDF Editor coordinate transforms (CropBox & rotation)", () => {
  test("viewport <-> PDF point and rect conversions round-trip across 0/90/180/270 rotations and CropBox offsets", () => {
    const crop = { x: 24, y: 36, width: 560, height: 740 };
    const sampleRect = { x: 0.15, y: 0.2, width: 0.3, height: 0.12 };

    for (const rotation of [0, 90, 180, 270]) {
      const pdfPt = viewportPointToPdfPoint({ x: 0.25, y: 0.35 }, crop, rotation);
      const backPt = pdfPointToViewportPoint(pdfPt, crop, rotation);
      expect(backPt.x).toBeCloseTo(0.25, 4);
      expect(backPt.y).toBeCloseTo(0.35, 4);

      const pdfRect = viewportRectToPdfRect(sampleRect, crop, rotation);
      expect(pdfRect.x).toBeGreaterThanOrEqual(crop.x - 1e-4);
      expect(pdfRect.y).toBeGreaterThanOrEqual(crop.y - 1e-4);
      const backRect = pdfRectToViewportRect(pdfRect, crop, rotation);
      expect(backRect.x).toBeCloseTo(sampleRect.x, 3);
      expect(backRect.y).toBeCloseTo(sampleRect.y, 3);
      expect(backRect.width).toBeCloseTo(sampleRect.width, 3);
      expect(backRect.height).toBeCloseTo(sampleRect.height, 3);
    }
  });
});

describe("PDF Editor sample PDF, form detection, filling & flattening", () => {
  test("createSampleFormPdf creates a 2-page PDF with interactive fields across every supported control type", async () => {
    const bytes = await createSampleFormPdf();
    expect(bytes.byteLength).toBeGreaterThan(2000);

    const inspected = await inspectPdfFormFields(bytes);
    expect(inspected.pageCount).toBe(2);

    const byName = new Map(inspected.fields.map((f) => [f.name, f]));
    expect(byName.get("full_name")?.kind).toBe("text");
    expect(byName.get("project_notes")?.multiline).toBe(true);
    expect(byName.get("plan_tier")?.kind).toBe("dropdown");
    expect(byName.get("plan_tier")?.options).toEqual(["Starter", "Professional", "Enterprise"]);
    expect(byName.get("billing_cycle")?.kind).toBe("radio");
    expect(byName.get("billing_cycle")?.widgets).toHaveLength(2);
    expect(byName.get("agree_to_terms")?.kind).toBe("checkbox");
    expect(byName.get("agree_to_terms")?.value).toBe(true);
    expect(byName.get("reviewer_name")?.widgets[0]?.pageIndex).toBe(1);

    for (const field of inspected.fields) {
      expect(field.widgets.length).toBeGreaterThan(0);
      for (const widget of field.widgets) {
        expect(widget.x).toBeGreaterThanOrEqual(0);
        expect(widget.y).toBeGreaterThanOrEqual(0);
        expect(widget.x + widget.width).toBeLessThanOrEqual(1.001);
        expect(widget.y + widget.height).toBeLessThanOrEqual(1.001);
      }
    }
  });

  test("fills text, checkbox, radio, dropdown, and optionList fields and supports flattening", async () => {
    // Build a custom PDF that also includes a PDFOptionList
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    const form = doc.getForm();
    const nameField = form.createTextField("applicant_name");
    nameField.addToPage(page, { x: 40, y: 700, width: 200, height: 24 });

    const agree = form.createCheckBox("consent");
    agree.addToPage(page, { x: 40, y: 660, width: 16, height: 16 });

    const radio = form.createRadioGroup("tier");
    radio.addOptionToPage("Basic", page, { x: 40, y: 620, width: 14, height: 14 });
    radio.addOptionToPage("Pro", page, { x: 100, y: 620, width: 14, height: 14 });

    const dropdown = form.createDropdown("country");
    dropdown.addOptions(["Canada", "India", "Germany"]);
    dropdown.addToPage(page, { x: 40, y: 570, width: 180, height: 24 });

    const optList = form.createOptionList("departments");
    optList.addOptions(["Design", "Engineering", "Operations"]);
    optList.enableMultiselect();
    optList.addToPage(page, { x: 40, y: 490, width: 180, height: 64 });

    const initialBytes = await doc.save();

    const inspected = await inspectPdfFormFields(initialBytes);
    expect(inspected.fields.map((f) => f.kind)).toEqual(["text", "checkbox", "radio", "dropdown", "optionList"]);

    const formValues = {
      applicant_name: "Priya Sharma",
      consent: true,
      tier: "Pro",
      country: "India",
      departments: ["Design", "Engineering"],
    };
    expect(countModifiedFormFields(formValues, inspected.fields)).toBe(5);

    // 1. Editable export (flattenForms: false)
    const editable = await applyEditsToPdfBytes(initialBytes, {
      formValues,
      annotations: [],
      flattenForms: false,
    });
    expect(editable.filledFieldCount).toBe(5);
    expect(editable.flattened).toBe(false);

    const reInspected = await inspectPdfFormFields(editable.bytes);
    const reMap = new Map(reInspected.fields.map((f) => [f.name, f.value]));
    expect(reMap.get("applicant_name")).toBe("Priya Sharma");
    expect(reMap.get("consent")).toBe(true);
    expect(reMap.get("tier")).toBe("Pro");
    expect(reMap.get("country")).toBe("India");
    expect(reMap.get("departments")).toEqual(["Design", "Engineering"]);

    // 2. Flattened export (flattenForms: true)
    const flattened = await applyEditsToPdfBytes(initialBytes, {
      formValues,
      annotations: [],
      flattenForms: true,
    });
    expect(flattened.flattened).toBe(true);
    const afterFlatten = await inspectPdfFormFields(flattened.bytes);
    expect(afterFlatten.fields).toHaveLength(0);
  });
});

describe("PDF Editor annotation burning & worker run", () => {
  test("burns all 7 annotation types cleanly into standard and rotated PDF pages", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage([612, 792]);
    p1.drawText("Contract clause A", { x: 50, y: 720, size: 12, font });
    const p2 = doc.addPage([612, 792]);
    p2.setRotation(degrees(90));
    p2.drawText("Rotated appendix", { x: 60, y: 680, size: 12, font });
    const inputBytes = await doc.save();

    const annotations = [
      clampAnnotation({
        id: "h1",
        kind: "highlight",
        pageIndex: 0,
        x: 0.08,
        y: 0.07,
        width: 0.3,
        height: 0.03,
        color: "#fde047",
        opacity: 0.4,
      }),
      clampAnnotation({
        id: "t1",
        kind: "text",
        pageIndex: 0,
        x: 0.1,
        y: 0.2,
        width: 0.35,
        height: 0.08,
        color: "#1d4ed8",
        fontSize: 13,
        text: "Approved by Legal — ready for signature.",
      }),
      clampAnnotation({
        id: "n1",
        kind: "note",
        pageIndex: 0,
        x: 0.55,
        y: 0.18,
        width: 0.3,
        height: 0.15,
        color: "#fef08a",
        title: "Review Note",
        text: "Confirm billing start date before final export.",
      }),
      clampAnnotation({
        id: "a1",
        kind: "arrow",
        pageIndex: 0,
        x: 0.1,
        y: 0.4,
        width: 0.2,
        height: 0.1,
        color: "#dc2626",
        strokeWidth: 2.5,
        start: { x: 0.12, y: 0.45 },
        end: { x: 0.34, y: 0.38 },
      }),
      clampAnnotation({
        id: "r1",
        kind: "rect",
        pageIndex: 0,
        x: 0.1,
        y: 0.55,
        width: 0.25,
        height: 0.12,
        color: "#15803d",
        strokeWidth: 2,
      }),
      clampAnnotation({
        id: "i1",
        kind: "ink",
        pageIndex: 0,
        x: 0,
        y: 0,
        width: 0.1,
        height: 0.1,
        color: "#111827",
        strokeWidth: 2,
        points: [
          { x: 0.15, y: 0.72 },
          { x: 0.2, y: 0.75 },
          { x: 0.26, y: 0.71 },
          { x: 0.32, y: 0.76 },
        ],
      }),
      clampAnnotation({
        id: "c1",
        kind: "checkmark",
        pageIndex: 1,
        x: 0.2,
        y: 0.2,
        width: 0.06,
        height: 0.06,
        color: "#15803d",
      }),
    ];

    // Round-trip serialization & translation helpers
    const parsed = parseAnnotations(serializeAnnotations(annotations));
    expect(parsed).toHaveLength(7);
    const shifted = translateAnnotation(parsed[3], 0.05, -0.05);
    expect(shifted.start.x).toBeCloseTo(0.17, 4);
    expect(shifted.end.y).toBeCloseTo(0.33, 4);

    // Run through worker entry point end-to-end
    const inputFile = makePdfFile(inputBytes, "agreement.pdf");
    const artifacts = [];
    const progressEvents = [];
    const result = await run({
      input: {
        files: [createToolRunFile("f1", inputFile)],
        text: "",
      },
      settings: {
        formValuesJson: serializeFormValues({}),
        annotationsJson: serializeAnnotations(parsed),
        flattenForms: false,
      },
      signal: new AbortController().signal,
      progress: (event) => progressEvents.push(event),
      writeArtifact: async ({ name, mime, source }) => {
        const bytes = source instanceof Uint8Array ? source : new Uint8Array(await source.arrayBuffer());
        const stored = { id: "out-1", name, mime, size: bytes.byteLength, bytes };
        artifacts.push(stored);
        return stored;
      },
    });

    expect(result.render).toBe("files");
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0].name).toBe("agreement-edited.pdf");
    expect(artifacts[0].mime).toBe("application/pdf");
    expect(artifacts[0].size).toBeGreaterThan(inputBytes.byteLength);
    expect(progressEvents.length).toBeGreaterThan(0);

    const outputDoc = await PDFDocument.load(artifacts[0].bytes);
    expect(outputDoc.getPageCount()).toBe(2);
    expect(result.stats.find((s) => s.label === "Annotations")?.value).toBe("7");
    expect(result.stats.find((s) => s.label === "Pages edited")?.value).toBe("2 / 2");
  });

  test("hooks validate requires at least one edit or flatten toggle", () => {
    expect(validate({ formValuesJson: "{}", annotationsJson: "[]", flattenForms: false })).not.toBeNull();
    expect(validate({ formValuesJson: '{"a":"1"}', annotationsJson: "[]", flattenForms: false })).toBeNull();
    expect(validate({ formValuesJson: "{}", annotationsJson: "[]", flattenForms: true })).toBeNull();
    expect(onPagesInspected()).toEqual({ formValuesJson: "{}", annotationsJson: "[]", flattenForms: false });
    expect(parseFormValues('{"a":"ok","b":true,"c":["x"]}')).toEqual({ a: "ok", b: true, c: ["x"] });
  });
});

describe("PDF Editor Table Extraction & CSV/JSON/Markdown formatters", () => {
  test("clusters positional X/Y text items into aligned rows & columns and auto-detects table regions", () => {
    const items = [
      // Header paragraph above the table
      { str: "Quarterly Financial Summary", x: 0.08, y: 0.08, width: 0.35, height: 0.02, hasEOL: true },
      // Table header row
      { str: "Item", x: 0.08, y: 0.25, width: 0.08, height: 0.015, hasEOL: false },
      { str: "Qty", x: 0.48, y: 0.251, width: 0.05, height: 0.015, hasEOL: false },
      { str: "Unit", x: 0.62, y: 0.25, width: 0.04, height: 0.015, hasEOL: false },
      { str: "Price", x: 0.665, y: 0.25, width: 0.05, height: 0.015, hasEOL: false },
      { str: "Total", x: 0.8, y: 0.25, width: 0.08, height: 0.015, hasEOL: true },
      // Row 1 (multi-word first cell split into two text fragments)
      { str: "Design", x: 0.08, y: 0.3, width: 0.07, height: 0.015, hasEOL: false },
      { str: "Sprint", x: 0.155, y: 0.3, width: 0.06, height: 0.015, hasEOL: false },
      { str: "10", x: 0.48, y: 0.301, width: 0.03, height: 0.015, hasEOL: false },
      { str: "$150", x: 0.62, y: 0.3, width: 0.06, height: 0.015, hasEOL: false },
      { str: "$1,500", x: 0.8, y: 0.3, width: 0.08, height: 0.015, hasEOL: true },
      // Row 2 (missing Unit Price cell)
      { str: "QA Review", x: 0.08, y: 0.35, width: 0.12, height: 0.015, hasEOL: false },
      { str: "4", x: 0.48, y: 0.35, width: 0.02, height: 0.015, hasEOL: false },
      { str: "$400", x: 0.8, y: 0.35, width: 0.06, height: 0.015, hasEOL: true },
      // Footer well below the table
      { str: "Thank you for your business.", x: 0.08, y: 0.9, width: 0.3, height: 0.014, hasEOL: true },
    ];

    const detected = autoDetectTableRegion(items);
    expect(detected).not.toBeNull();
    expect(detected.y).toBeGreaterThan(0.2);
    expect(detected.y + detected.height).toBeLessThan(0.5);

    const extracted = extractTableFromTextItems(items, detected);
    expect(extracted.rows).toEqual([
      ["Item", "Qty", "Unit Price", "Total"],
      ["Design Sprint", "10", "$150", "$1,500"],
      ["QA Review", "4", "", "$400"],
    ]);
  });

  test("extracts the real invoice table from createSampleFormPdf via pdfjs-dist text extraction", async () => {
    const sampleBytes = await createSampleFormPdf();
    const sampleFile = makePdfFile(sampleBytes, "sample.pdf");
    const session = await openPdfInspectionSession(
      createToolRunFile("sample-1", sampleFile),
      180,
      new AbortController().signal,
    );
    try {
      const textPages = await session.extractText([1, 2]);
      expect(textPages).toHaveLength(2);
      const page1Items = textPages[0].items;
      expect(page1Items.length).toBeGreaterThan(15);

      const region = autoDetectTableRegion(page1Items);
      expect(region).not.toBeNull();
      const table = extractTableFromTextItems(page1Items, region);
      expect(table.rows).toHaveLength(6);
      expect(table.rows.every((row) => row.length === 4)).toBe(true);
      expect(table.rows[0]).toEqual(["Service Item", "Hours", "Rate", "Subtotal"]);
      expect(table.rows[5]).toEqual(["Estimated Total", "80", "-", "$11,880.00"]);

      const page2Items = textPages[1].items;
      const region2 = autoDetectTableRegion(page2Items);
      expect(region2).not.toBeNull();
      const table2 = extractTableFromTextItems(page2Items, region2);
      expect(table2.rows).toHaveLength(6);
      expect(table2.rows.every((row) => row.length === 5)).toBe(true);
      expect(table2.rows[0]).toEqual(["Quarter", "Region", "Seats", "Usage (GB)", "Amount"]);
      expect(table2.rows[5]).toEqual(["Annual Total", "All Regions", "130", "2,360", "$6,440.00"]);
    } finally {
      await session.close();
    }
  }, 20_000);

  test("auto-detects full multi-line VAPT report table without cutting off and merges wrapped cells into 5 logical rows", () => {
    const h = 0.012;
    const lineStep = 0.0155; // tight intra-cell wrapped leading (~1.29x height)
    const rowGap = 0.028; // clear inter-row gap (~2.33x height)

    const items = [
      // Page header / logo & report headings above the table
      { str: "Fynd", x: 0.78, y: 0.06, width: 0.08, height: 0.022, hasEOL: true },
      { str: "Confidential", x: 0.79, y: 0.088, width: 0.07, height: 0.01, hasEOL: true },
      { str: "Assessment Scope", x: 0.14, y: 0.16, width: 0.24, height: 0.024, hasEOL: true },
      { str: "Application Scope", x: 0.14, y: 0.21, width: 0.16, height: 0.015, hasEOL: true },

      // Table Header Row (y = 0.245)
      { str: "Application / Artifact", x: 0.15, y: 0.245, width: 0.16, height: h, hasEOL: false },
      { str: "In-scope Hosts", x: 0.38, y: 0.245, width: 0.12, height: h, hasEOL: false },
      { str: "Access / Notes", x: 0.62, y: 0.245, width: 0.12, height: h, hasEOL: true },
    ];

    const addWrappedRow = (startY, col1Lines, col2Text, col3Lines) => {
      const maxLines = Math.max(col1Lines.length, 1, col3Lines.length);
      for (let i = 0; i < maxLines; i += 1) {
        const y = startY + i * lineStep;
        if (col1Lines[i]) {
          items.push({
            str: col1Lines[i],
            x: 0.15,
            y,
            width: Math.min(0.19, col1Lines[i].length * 0.0068),
            height: h,
            hasEOL: false,
          });
        }
        if (i === 0 && col2Text) {
          items.push({
            str: col2Text,
            x: 0.38,
            y,
            width: Math.min(0.2, col2Text.length * 0.0068),
            height: h,
            hasEOL: false,
          });
        }
        if (col3Lines[i]) {
          items.push({
            str: col3Lines[i],
            x: 0.62,
            y,
            width: Math.min(0.25, col3Lines[i].length * 0.0068),
            height: h,
            hasEOL: true,
          });
        }
      }
      return startY + (maxLines - 1) * lineStep;
    };

    const row1End = addWrappedRow(
      0.278,
      ["Kaily Console", "Dynamic application scan of", "the UAT console host in the", "supplied OWASP ZAP exports."],
      "https://console.uat.fyndx1.de",
      ["Authentication state, scan policy,", "and crawl coverage were not", "supplied."],
    );

    const repoCol3 = ["No live service access, credentials,", "runtime execution, or exploit", "validation."];

    const row2End = addWrappedRow(
      row1End + rowGap,
      [
        "Kaily - Neo repository",
        "Offline static source and",
        "dependency review of the",
        "supplied local repository",
        "snapshot.",
      ],
      "Not supplied",
      repoCol3,
    );

    const row3End = addWrappedRow(
      row2End + rowGap,
      [
        "Kaily - Seraph repository",
        "Offline static source and",
        "dependency review of the",
        "supplied local repository",
        "snapshot.",
      ],
      "Not supplied",
      repoCol3,
    );

    const row4End = addWrappedRow(
      row3End + rowGap,
      [
        "Kaily - Binary repository",
        "Offline static source and",
        "dependency review of the",
        "supplied local repository",
        "snapshot.",
      ],
      "Not supplied",
      repoCol3,
    );

    const detected = autoDetectTableRegion(items);
    expect(detected).not.toBeNull();
    // Excludes logo and "Assessment Scope" / "Application Scope" headings above the header row
    expect(detected.y).toBeGreaterThan(0.225);
    expect(detected.y).toBeLessThan(0.245);
    // Captures the full height through the final "snapshot." line (including descenders) of Row 4
    expect(detected.y + detected.height).toBeGreaterThan(row4End + h);

    const extracted = extractTableFromTextItems(items, detected);
    expect(extracted.rows).toEqual([
      ["Application / Artifact", "In-scope Hosts", "Access / Notes"],
      [
        "Kaily Console Dynamic application scan of the UAT console host in the supplied OWASP ZAP exports.",
        "https://console.uat.fyndx1.de",
        "Authentication state, scan policy, and crawl coverage were not supplied.",
      ],
      [
        "Kaily - Neo repository Offline static source and dependency review of the supplied local repository snapshot.",
        "Not supplied",
        "No live service access, credentials, runtime execution, or exploit validation.",
      ],
      [
        "Kaily - Seraph repository Offline static source and dependency review of the supplied local repository snapshot.",
        "Not supplied",
        "No live service access, credentials, runtime execution, or exploit validation.",
      ],
      [
        "Kaily - Binary repository Offline static source and dependency review of the supplied local repository snapshot.",
        "Not supplied",
        "No live service access, credentials, runtime execution, or exploit validation.",
      ],
    ]);
  });

  test("handles zero-padding wrapped tables, tightly-packed single-line dense tables, and horizontal ruling lines", () => {
    const h = 0.012;

    // 1. Uniform tight spacing (no extra inter-row gap) with wrapped cells in Col 1 & Col 3
    const uniformWrapped = [
      { str: "Artifact", x: 0.1, y: 0.2, width: 0.1, height: h, hasEOL: false },
      { str: "Host", x: 0.42, y: 0.2, width: 0.08, height: h, hasEOL: false },
      { str: "Notes", x: 0.65, y: 0.2, width: 0.09, height: h, hasEOL: true },
      // Row 1 (2 lines, dy = 0.016 throughout)
      { str: "API Gateway", x: 0.1, y: 0.216, width: 0.12, height: h, hasEOL: false },
      { str: "api.example.com", x: 0.42, y: 0.216, width: 0.14, height: h, hasEOL: false },
      { str: "Rate limiting verified", x: 0.65, y: 0.216, width: 0.18, height: h, hasEOL: true },
      { str: "edge proxy layer", x: 0.1, y: 0.232, width: 0.14, height: h, hasEOL: false },
      { str: "on public endpoints.", x: 0.65, y: 0.232, width: 0.17, height: h, hasEOL: true },
      // Row 2 starts right below at identical dy = 0.016, reopening Host column
      { str: "Worker Pool", x: 0.1, y: 0.248, width: 0.12, height: h, hasEOL: false },
      { str: "Internal only", x: 0.42, y: 0.248, width: 0.11, height: h, hasEOL: false },
      { str: "Offline review.", x: 0.65, y: 0.248, width: 0.13, height: h, hasEOL: true },
    ];
    const wrappedRegion = autoDetectTableRegion(uniformWrapped);
    expect(wrappedRegion).not.toBeNull();
    const wrappedTable = extractTableFromTextItems(uniformWrapped, wrappedRegion);
    expect(wrappedTable.rows).toEqual([
      ["Artifact", "Host", "Notes"],
      ["API Gateway edge proxy layer", "api.example.com", "Rate limiting verified on public endpoints."],
      ["Worker Pool", "Internal only", "Offline review."],
    ]);

    // 2. Tightly-packed single-line dense table (dy = 1.4x height, all 3 cols filled on every row)
    //    MUST NOT merge distinct single-line rows!
    const denseSingleLine = [
      { str: "Code", x: 0.1, y: 0.2, width: 0.08, height: h, hasEOL: false },
      { str: "Severity", x: 0.4, y: 0.2, width: 0.09, height: h, hasEOL: false },
      { str: "Status", x: 0.7, y: 0.2, width: 0.08, height: h, hasEOL: true },
      { str: "VAPT-01", x: 0.1, y: 0.217, width: 0.09, height: h, hasEOL: false },
      { str: "High", x: 0.4, y: 0.217, width: 0.06, height: h, hasEOL: false },
      { str: "Open", x: 0.7, y: 0.217, width: 0.06, height: h, hasEOL: true },
      { str: "VAPT-02", x: 0.1, y: 0.234, width: 0.09, height: h, hasEOL: false },
      { str: "Medium", x: 0.4, y: 0.234, width: 0.08, height: h, hasEOL: false },
      { str: "Fixed", x: 0.7, y: 0.234, width: 0.06, height: h, hasEOL: true },
      { str: "VAPT-03", x: 0.1, y: 0.251, width: 0.09, height: h, hasEOL: false },
      { str: "Low", x: 0.4, y: 0.251, width: 0.05, height: h, hasEOL: false },
      { str: "Closed", x: 0.7, y: 0.251, width: 0.07, height: h, hasEOL: true },
    ];
    const denseRegion = autoDetectTableRegion(denseSingleLine);
    expect(denseRegion).not.toBeNull();
    const denseTable = extractTableFromTextItems(denseSingleLine, denseRegion);
    expect(denseTable.rows).toEqual([
      ["Code", "Severity", "Status"],
      ["VAPT-01", "High", "Open"],
      ["VAPT-02", "Medium", "Fixed"],
      ["VAPT-03", "Low", "Closed"],
    ]);

    // 3. Explicit horizontal ruling lines separate rows even when every column wraps onto 2 lines
    const ruledItems = [
      // 2-line header enclosed by first horizontal rule at y = 0.232
      { str: "Target", x: 0.1, y: 0.2, width: 0.09, height: h, hasEOL: false },
      { str: "Finding", x: 0.5, y: 0.2, width: 0.09, height: h, hasEOL: true },
      { str: "Service", x: 0.1, y: 0.215, width: 0.09, height: h, hasEOL: false },
      { str: "Summary", x: 0.5, y: 0.215, width: 0.1, height: h, hasEOL: true },
      // Row 1 (both columns wrap, separated from Row 2 by rule at y = 0.272)
      { str: "Auth", x: 0.1, y: 0.24, width: 0.06, height: h, hasEOL: false },
      { str: "Weak token", x: 0.5, y: 0.24, width: 0.12, height: h, hasEOL: true },
      { str: "Gateway", x: 0.1, y: 0.255, width: 0.09, height: h, hasEOL: false },
      { str: "entropy detected", x: 0.5, y: 0.255, width: 0.16, height: h, hasEOL: true },
      // Row 2
      { str: "Billing", x: 0.1, y: 0.28, width: 0.08, height: h, hasEOL: false },
      { str: "Missing rate", x: 0.5, y: 0.28, width: 0.13, height: h, hasEOL: true },
      { str: "Webhook", x: 0.1, y: 0.295, width: 0.09, height: h, hasEOL: false },
      { str: "limit guard", x: 0.5, y: 0.295, width: 0.11, height: h, hasEOL: true },
    ];
    const rules = [
      { y: 0.232, x1: 0.09, x2: 0.85 },
      { y: 0.272, x1: 0.09, x2: 0.85 },
      { y: 0.315, x1: 0.09, x2: 0.85 },
    ];
    const ruledTable = extractTableFromTextItems(
      ruledItems,
      { x: 0.08, y: 0.19, width: 0.8, height: 0.14 },
      { horizontalLines: rules },
    );
    expect(ruledTable.rows).toEqual([
      ["Target Service", "Finding Summary"],
      ["Auth Gateway", "Weak token entropy detected"],
      ["Billing Webhook", "Missing rate limit guard"],
    ]);

    // 4. Bold cell title followed by slightly looser subtitle gap (0.020) vs tight body leading (0.014) vs row gap (0.028)
    const titledCells = [
      { str: "Artifact", x: 0.12, y: 0.2, width: 0.1, height: h, hasEOL: false },
      { str: "Host", x: 0.42, y: 0.2, width: 0.08, height: h, hasEOL: false },
      { str: "Notes", x: 0.65, y: 0.2, width: 0.09, height: h, hasEOL: true },
      // Row 1: title at 0.232, subtitle at 0.252 (+0.020), wrapped lines at +0.014
      { str: "Kaily Console", x: 0.12, y: 0.232, width: 0.12, height: h, hasEOL: false },
      { str: "https://console.uat.fyndx1.de", x: 0.42, y: 0.232, width: 0.19, height: h, hasEOL: false },
      { str: "Auth state and policy", x: 0.65, y: 0.232, width: 0.16, height: h, hasEOL: true },
      { str: "Dynamic application scan of", x: 0.12, y: 0.252, width: 0.18, height: h, hasEOL: false },
      { str: "were not supplied.", x: 0.65, y: 0.252, width: 0.14, height: h, hasEOL: true },
      { str: "the UAT console host.", x: 0.12, y: 0.266, width: 0.15, height: h, hasEOL: true },
      // Row 2: starts after row gap (+0.028 => 0.294)
      { str: "Kaily - Neo repo", x: 0.12, y: 0.294, width: 0.13, height: h, hasEOL: false },
      { str: "Not supplied", x: 0.42, y: 0.294, width: 0.1, height: h, hasEOL: false },
      { str: "Offline static source", x: 0.65, y: 0.294, width: 0.15, height: h, hasEOL: true },
      { str: "Dependency review of", x: 0.12, y: 0.314, width: 0.15, height: h, hasEOL: false },
      { str: "review only.", x: 0.65, y: 0.314, width: 0.1, height: h, hasEOL: true },
      { str: "local snapshot.", x: 0.12, y: 0.328, width: 0.12, height: h, hasEOL: true },
    ];
    const titledRegion = autoDetectTableRegion(titledCells);
    expect(titledRegion).not.toBeNull();
    const titledTable = extractTableFromTextItems(titledCells, titledRegion);
    expect(titledTable.rows).toEqual([
      ["Artifact", "Host", "Notes"],
      [
        "Kaily Console Dynamic application scan of the UAT console host.",
        "https://console.uat.fyndx1.de",
        "Auth state and policy were not supplied.",
      ],
      ["Kaily - Neo repo Dependency review of local snapshot.", "Not supplied", "Offline static source review only."],
    ]);
  });

  test("cleans empty rows/cols and formats RFC-4180 CSV, JSON, and Markdown tables accurately", () => {
    const raw = [
      ["Name", "", "Notes | Meta", "Amount"],
      ["", "", "", ""],
      ['Acme, "North"', "", "Line 1\nLine 2", "$1,200"],
      ["Beta Co", "", "Standard | Pro", "$850"],
    ];

    const cleaned = cleanEmptyRowsAndCols(raw);
    expect(cleaned).toEqual([
      ["Name", "Notes | Meta", "Amount"],
      ['Acme, "North"', "Line 1\nLine 2", "$1,200"],
      ["Beta Co", "Standard | Pro", "$850"],
    ]);

    const csv = tableToCsv(cleaned);
    expect(csv).toBe(
      'Name,Notes | Meta,Amount\n"Acme, ""North""","Line 1\nLine 2","$1,200"\nBeta Co,Standard | Pro,$850',
    );

    const jsonWithHeader = JSON.parse(tableToJson(cleaned, true));
    expect(jsonWithHeader).toEqual([
      { Name: 'Acme, "North"', "Notes | Meta": "Line 1\nLine 2", Amount: "$1,200" },
      { Name: "Beta Co", "Notes | Meta": "Standard | Pro", Amount: "$850" },
    ]);

    const jsonNoHeader = JSON.parse(tableToJson(cleaned, false));
    expect(jsonNoHeader).toHaveLength(3);
    expect(jsonNoHeader[0][0]).toBe("Name");

    const md = tableToMarkdown(cleaned, true);
    expect(md).toContain("| Name | Notes \\| Meta | Amount |");
    expect(md).toContain("| --- | --- | --- |");
    expect(md).toContain('| Acme, "North" | Line 1 Line 2 | $1,200 |');
  });
});

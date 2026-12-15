import type { PDFDocument, PDFFont, PDFPage } from "pdf-lib";

import {
  hexToRgbUnit,
  humanizeFieldName,
  normalizeRotation,
  pdfRectToViewportRect,
  toWinAnsiSafe,
  viewportPointToPdfPoint,
  viewportRectToPdfRect,
  type DetectedFormField,
  type FormFieldWidget,
  type FormValuesMap,
  type PdfAnnotation,
  type PdfCropBox,
} from "./plan.ts";

export type PdfFormInspectionResult = {
  readonly fields: readonly DetectedFormField[];
  readonly pageCount: number;
};

export type ApplyEditsOptions = {
  readonly formValues: FormValuesMap;
  readonly annotations: readonly PdfAnnotation[];
  readonly flattenForms: boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (completed: number, total: number, stage: string) => void;
};

export type ApplyEditsResult = {
  readonly bytes: Uint8Array;
  readonly filledFieldCount: number;
  readonly annotationCount: number;
  readonly affectedPages: readonly number[];
  readonly pageCount: number;
  readonly flattened: boolean;
};

function getPageCropBox(page: PDFPage): PdfCropBox {
  const crop = page.getCropBox();
  const width = crop.width || page.getWidth();
  const height = crop.height || page.getHeight();
  return {
    x: crop.x ?? 0,
    y: crop.y ?? 0,
    width,
    height,
  };
}

function wrapTextLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const safe = toWinAnsiSafe(text);
  if (!safe.trim()) return [];
  const paragraphs = safe.split("\n");
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) {
      lines.push("");
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/**
 * Inspects a PDF binary for interactive form fields and maps every widget to
 * its page index and normalized upright viewport rectangle.
 */
export async function inspectPdfFormFields(bytes: Uint8Array): Promise<PdfFormInspectionResult> {
  const {
    PDFArray,
    PDFCheckBox,
    PDFDict,
    PDFDocument: Document,
    PDFDropdown,
    PDFName,
    PDFOptionList,
    PDFRadioGroup,
    PDFRef,
    PDFTextField,
  } = await import("pdf-lib");

  const pdf = await Document.load(bytes, {
    ignoreEncryption: false,
    updateMetadata: false,
  });
  const pages = pdf.getPages();

  // Map page ref string -> 0-based page index, and widget dict -> 0-based page index.
  const pageIndexByRef = new Map<string, number>();
  const pageIndexByAnnotRef = new Map<string, number>();
  const pageIndexByAnnotDict = new Map<unknown, number>();

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i]!;
    pageIndexByRef.set(page.ref.toString(), i);
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    for (let j = 0; j < annots.size(); j += 1) {
      const raw = annots.get(j);
      if (raw instanceof PDFRef) {
        pageIndexByAnnotRef.set(raw.toString(), i);
        const lookedUp = pdf.context.lookup(raw);
        if (lookedUp instanceof PDFDict) {
          pageIndexByAnnotDict.set(lookedUp, i);
        }
      } else if (raw instanceof PDFDict) {
        pageIndexByAnnotDict.set(raw, i);
      }
    }
  }

  let rawFields: ReturnType<ReturnType<PDFDocument["getForm"]>["getFields"]>;
  try {
    rawFields = pdf.getForm().getFields();
  } catch {
    return { fields: [], pageCount: pages.length };
  }

  const detected: DetectedFormField[] = [];

  for (const field of rawFields) {
    let kind: DetectedFormField["kind"] | null = null;
    let value: DetectedFormField["value"] = "";
    let options: readonly string[] | undefined;
    let multiline: boolean | undefined;
    let multiselect: boolean | undefined;

    if (field instanceof PDFTextField) {
      kind = "text";
      value = field.getText() ?? "";
      multiline = field.isMultiline();
    } else if (field instanceof PDFCheckBox) {
      kind = "checkbox";
      value = field.isChecked();
    } else if (field instanceof PDFRadioGroup) {
      kind = "radio";
      options = field.getOptions();
      value = field.getSelected() ?? "";
    } else if (field instanceof PDFDropdown) {
      kind = "dropdown";
      options = field.getOptions();
      multiselect = field.isMultiselect();
      const selected = field.getSelected();
      value = multiselect ? selected : (selected[0] ?? "");
    } else if (field instanceof PDFOptionList) {
      kind = "optionList";
      options = field.getOptions();
      multiselect = field.isMultiselect();
      const selected = field.getSelected();
      value = multiselect ? selected : (selected[0] ?? "");
    }

    if (!kind) continue;

    const acroWidgets = field.acroField.getWidgets();
    const widgets: FormFieldWidget[] = [];

    for (let widgetIndex = 0; widgetIndex < acroWidgets.length; widgetIndex += 1) {
      const widget = acroWidgets[widgetIndex]!;
      let pageIndex: number | undefined;

      const pageRef = widget.P();
      if (pageRef) {
        pageIndex = pageIndexByRef.get(pageRef.toString());
      }
      if (pageIndex === undefined) {
        pageIndex = pageIndexByAnnotDict.get(widget.dict);
      }
      if (pageIndex === undefined) {
        // Fallback: lookup ref via context reverse search if available.
        const maybeRef = pdf.context.getObjectRef(widget.dict);
        if (maybeRef) {
          pageIndex = pageIndexByAnnotRef.get(maybeRef.toString());
        }
      }
      if (pageIndex === undefined) {
        pageIndex = 0;
      }

      const page = pages[pageIndex];
      if (!page) continue;

      const crop = getPageCropBox(page);
      const rotation = normalizeRotation(page.getRotation().angle);
      const rawRect = widget.getRectangle();
      const normalized = pdfRectToViewportRect(rawRect, crop, rotation);

      let optionValue: string | undefined;
      if (kind === "radio") {
        const onValue = widget.getOnValue();
        const decoded = onValue ? onValue.decodeText() : undefined;
        if (decoded && options?.includes(decoded)) {
          optionValue = decoded;
        } else if (options && widgetIndex < options.length) {
          optionValue = options[widgetIndex];
        } else if (decoded) {
          optionValue = decoded;
        }
      }

      widgets.push({
        pageIndex,
        x: normalized.x,
        y: normalized.y,
        width: normalized.width,
        height: normalized.height,
        ...(optionValue !== undefined ? { optionValue } : {}),
      });
    }

    const name = field.getName();
    detected.push({
      name,
      label: humanizeFieldName(name),
      kind,
      readOnly: field.isReadOnly(),
      required: field.isRequired(),
      ...(multiline !== undefined ? { multiline } : {}),
      ...(multiselect !== undefined ? { multiselect } : {}),
      ...(options !== undefined ? { options } : {}),
      value,
      widgets,
    });
  }

  return {
    fields: detected,
    pageCount: pages.length,
  };
}

/**
 * Applies interactive form fills, optional flattening, and all page annotations
 * onto a PDF document and returns the updated PDF bytes.
 */
export async function applyEditsToPdfBytes(bytes: Uint8Array, options: ApplyEditsOptions): Promise<ApplyEditsResult> {
  const {
    LineCapStyle,
    PDFCheckBox,
    PDFDocument: Document,
    PDFDropdown,
    PDFOptionList,
    PDFRadioGroup,
    PDFTextField,
    StandardFonts,
    degrees,
    rgb,
  } = await import("pdf-lib");

  options.signal?.throwIfAborted();
  const totalSteps = Math.max(1, options.annotations.length + 2);
  options.onProgress?.(0, totalSteps, "Loading PDF");

  const pdf = await Document.load(bytes, {
    ignoreEncryption: false,
    updateMetadata: false,
  });
  const pages = pdf.getPages();
  const pageCount = pages.length;
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdf.embedFont(StandardFonts.HelveticaBold);

  const affectedPages = new Set<number>();
  let filledFieldCount = 0;

  // 1. Fill interactive form fields
  const formValueEntries = Object.entries(options.formValues);
  const hasFormFields = (() => {
    try {
      return pdf.getForm().getFields().length > 0;
    } catch {
      return false;
    }
  })();

  if (hasFormFields) {
    const form = pdf.getForm();
    const pageIndexByRef = new Map<string, number>();
    for (let i = 0; i < pages.length; i += 1) {
      pageIndexByRef.set(pages[i]!.ref.toString(), i);
    }

    for (const [fieldName, rawValue] of formValueEntries) {
      options.signal?.throwIfAborted();
      let field;
      try {
        field = form.getField(fieldName);
      } catch {
        continue;
      }
      if (field.isReadOnly()) continue;

      let applied = false;
      if (field instanceof PDFTextField && typeof rawValue === "string") {
        field.setText(toWinAnsiSafe(rawValue));
        applied = true;
      } else if (field instanceof PDFCheckBox && typeof rawValue === "boolean") {
        if (rawValue) field.check();
        else field.uncheck();
        applied = true;
      } else if (field instanceof PDFRadioGroup && typeof rawValue === "string") {
        const validOptions = field.getOptions();
        if (rawValue && validOptions.includes(rawValue)) {
          field.select(rawValue);
          applied = true;
        } else if (!rawValue) {
          field.clear();
          applied = true;
        }
      } else if (field instanceof PDFDropdown) {
        const validOptions = field.getOptions();
        if (typeof rawValue === "string") {
          if (!rawValue) {
            field.clear();
            applied = true;
          } else if (validOptions.includes(rawValue) || field.isEditable()) {
            field.select(rawValue);
            applied = true;
          }
        } else if (Array.isArray(rawValue)) {
          const valid = rawValue.filter((entry) => validOptions.includes(entry));
          if (valid.length > 0) {
            field.select(valid);
            applied = true;
          } else {
            field.clear();
            applied = true;
          }
        }
      } else if (field instanceof PDFOptionList) {
        const validOptions = field.getOptions();
        if (typeof rawValue === "string") {
          if (!rawValue) {
            field.clear();
            applied = true;
          } else if (validOptions.includes(rawValue)) {
            field.select(rawValue);
            applied = true;
          }
        } else if (Array.isArray(rawValue)) {
          const valid = rawValue.filter((entry) => validOptions.includes(entry));
          if (valid.length > 0) {
            field.select(valid);
            applied = true;
          } else {
            field.clear();
            applied = true;
          }
        }
      }

      if (applied) {
        filledFieldCount += 1;
        for (const widget of field.acroField.getWidgets()) {
          const pRef = widget.P();
          const idx = pRef ? pageIndexByRef.get(pRef.toString()) : undefined;
          affectedPages.add((idx ?? 0) + 1);
        }
      }
    }

    if (filledFieldCount > 0 || options.flattenForms) {
      try {
        form.updateFieldAppearances(font);
      } catch {
        // Some third-party PDFs carry non-standard appearance streams; continue safely.
      }
    }
    if (options.flattenForms) {
      form.flatten();
      for (let p = 1; p <= pageCount; p += 1) {
        affectedPages.add(p);
      }
    }
  }

  options.onProgress?.(1, totalSteps, "Applying annotations");

  // 2. Burn annotations onto pages
  let appliedAnnotations = 0;
  for (let index = 0; index < options.annotations.length; index += 1) {
    options.signal?.throwIfAborted();
    const annotation = options.annotations[index]!;
    if (annotation.pageIndex < 0 || annotation.pageIndex >= pageCount) continue;

    const page = pages[annotation.pageIndex]!;
    const crop = getPageCropBox(page);
    const rotation = normalizeRotation(page.getRotation().angle);
    const { r, g, b } = hexToRgbUnit(annotation.color);
    const color = rgb(r, g, b);
    const opacity = annotation.opacity ?? (annotation.kind === "highlight" ? 0.38 : 1);
    const strokeWidth = annotation.strokeWidth ?? 2;

    affectedPages.add(annotation.pageIndex + 1);
    appliedAnnotations += 1;

    if (annotation.kind === "highlight") {
      const rect = viewportRectToPdfRect(annotation, crop, rotation);
      page.drawRectangle({
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        color,
        opacity,
      });
    } else if (annotation.kind === "rect") {
      const rect = viewportRectToPdfRect(annotation, crop, rotation);
      page.drawRectangle({
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        borderColor: color,
        borderWidth: strokeWidth,
        borderOpacity: opacity,
      });
    } else if (annotation.kind === "arrow" && annotation.start && annotation.end) {
      const start = viewportPointToPdfPoint(annotation.start, crop, rotation);
      const end = viewportPointToPdfPoint(annotation.end, crop, rotation);
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const length = Math.hypot(dx, dy);

      page.drawLine({
        start,
        end,
        thickness: strokeWidth,
        color,
        opacity,
        lineCap: LineCapStyle.Round,
      });

      if (length > 2) {
        const headLength = Math.min(Math.max(8, strokeWidth * 4.5), length * 0.45);
        const angle = Math.atan2(dy, dx);
        const spread = Math.PI / 6;
        const wing1 = {
          x: end.x - headLength * Math.cos(angle - spread),
          y: end.y - headLength * Math.sin(angle - spread),
        };
        const wing2 = {
          x: end.x - headLength * Math.cos(angle + spread),
          y: end.y - headLength * Math.sin(angle + spread),
        };
        page.drawLine({
          start: end,
          end: wing1,
          thickness: strokeWidth,
          color,
          opacity,
          lineCap: LineCapStyle.Round,
        });
        page.drawLine({
          start: end,
          end: wing2,
          thickness: strokeWidth,
          color,
          opacity,
          lineCap: LineCapStyle.Round,
        });
      }
    } else if (annotation.kind === "ink" && annotation.points && annotation.points.length >= 2) {
      const pdfPoints = annotation.points.map((pt) => viewportPointToPdfPoint(pt, crop, rotation));
      for (let i = 1; i < pdfPoints.length; i += 1) {
        page.drawLine({
          start: pdfPoints[i - 1]!,
          end: pdfPoints[i]!,
          thickness: strokeWidth,
          color,
          opacity,
          lineCap: LineCapStyle.Round,
        });
      }
    } else if (annotation.kind === "checkmark") {
      const rect = viewportRectToPdfRect(annotation, crop, rotation);
      const size = Math.min(rect.width, rect.height);
      const pLeft = viewportPointToPdfPoint(
        { x: annotation.x + annotation.width * 0.16, y: annotation.y + annotation.height * 0.54 },
        crop,
        rotation,
      );
      const pMid = viewportPointToPdfPoint(
        { x: annotation.x + annotation.width * 0.42, y: annotation.y + annotation.height * 0.78 },
        crop,
        rotation,
      );
      const pRight = viewportPointToPdfPoint(
        { x: annotation.x + annotation.width * 0.86, y: annotation.y + annotation.height * 0.2 },
        crop,
        rotation,
      );
      const thickness = Math.max(1.6, Math.min(6, size * 0.14));
      page.drawLine({
        start: pLeft,
        end: pMid,
        thickness,
        color,
        opacity,
        lineCap: LineCapStyle.Round,
      });
      page.drawLine({
        start: pMid,
        end: pRight,
        thickness,
        color,
        opacity,
        lineCap: LineCapStyle.Round,
      });
    } else if (annotation.kind === "text") {
      const rawText = (annotation.text ?? "").trim();
      if (rawText) {
        const rect = viewportRectToPdfRect(annotation, crop, rotation);
        const fontSize = Math.max(8, Math.min(36, annotation.fontSize ?? 13));
        const padding = 4;
        const maxWidth = Math.max(20, (rotation === 90 || rotation === 270 ? rect.height : rect.width) - padding * 2);
        const lines = wrapTextLines(rawText, font, fontSize, maxWidth);
        const lineHeight = fontSize * 1.25;

        for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
          const line = lines[lineIdx]!;
          if (!line) continue;
          const yNorm = annotation.y + ((lineIdx + 0.85) * lineHeight) / Math.max(1, crop.height);
          if (yNorm > annotation.y + annotation.height + 0.02) break;
          const origin = viewportPointToPdfPoint({ x: annotation.x + 0.005, y: yNorm }, crop, rotation);
          page.drawText(line, {
            x: origin.x,
            y: origin.y,
            size: fontSize,
            font,
            color,
            opacity,
            ...(rotation !== 0 ? { rotate: degrees(rotation) } : {}),
          });
        }
      }
    } else if (annotation.kind === "note") {
      const rect = viewportRectToPdfRect(annotation, crop, rotation);
      // Warm note card fill + darker amber border
      page.drawRectangle({
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        color,
        opacity: 0.92,
        borderColor: rgb(0.71, 0.53, 0.04),
        borderWidth: 1,
      });

      const title = toWinAnsiSafe((annotation.title ?? "Note").trim() || "Note");
      const body = (annotation.text ?? "").trim();
      const noteFontSize = Math.max(8, Math.min(13, annotation.fontSize ?? 10));
      const lineHeight = noteFontSize * 1.28;
      const maxWidth = Math.max(24, (rotation === 90 || rotation === 270 ? rect.height : rect.width) - 12);

      const titleOrigin = viewportPointToPdfPoint(
        { x: annotation.x + 0.008, y: annotation.y + (lineHeight * 1.1) / Math.max(1, crop.height) },
        crop,
        rotation,
      );
      page.drawText(title, {
        x: titleOrigin.x,
        y: titleOrigin.y,
        size: noteFontSize,
        font: boldFont,
        color: rgb(0.15, 0.15, 0.17),
        ...(rotation !== 0 ? { rotate: degrees(rotation) } : {}),
      });

      if (body) {
        const lines = wrapTextLines(body, font, noteFontSize, maxWidth);
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
          const line = lines[lineIdx]!;
          if (!line) continue;
          const yNorm = annotation.y + ((lineIdx + 2.2) * lineHeight) / Math.max(1, crop.height);
          if (yNorm > annotation.y + annotation.height - 0.005) break;
          const origin = viewportPointToPdfPoint({ x: annotation.x + 0.008, y: yNorm }, crop, rotation);
          page.drawText(line, {
            x: origin.x,
            y: origin.y,
            size: noteFontSize,
            font,
            color: rgb(0.12, 0.12, 0.15),
            ...(rotation !== 0 ? { rotate: degrees(rotation) } : {}),
          });
        }
      }
    }

    options.onProgress?.(index + 1, totalSteps, "Applying annotations");
  }

  options.signal?.throwIfAborted();
  options.onProgress?.(totalSteps - 1, totalSteps, "Saving edited PDF");

  const savedBytes = await pdf.save({ updateFieldAppearances: false });
  return {
    bytes: savedBytes,
    filledFieldCount,
    annotationCount: appliedAnnotations,
    affectedPages: [...affectedPages].sort((a, b) => a - b),
    pageCount,
    flattened: options.flattenForms && hasFormFields,
  };
}

/**
 * Generates a realistic 2-page interactive sample PDF client-side containing:
 * - Page 1: Interactive Client Intake Form (text, multiline, dropdown, radio, checkboxes)
 *   + a structured 5-row Invoice Estimate Table ready for instant Table Extraction.
 * - Page 2: Quarterly Usage & Cost Breakdown table + Review Notes box for multi-page testing.
 */
export async function createSampleFormPdf(): Promise<Uint8Array> {
  const { PDFDocument: Document, StandardFonts, rgb } = await import("pdf-lib");

  const pdf = await Document.create();
  pdf.setTitle("Northstar Studio — Client Intake & Service Estimate");
  pdf.setCreator("Canopy PDF Editor");

  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const form = pdf.getForm();

  const ink = rgb(0.1, 0.12, 0.16);
  const muted = rgb(0.4, 0.44, 0.52);
  const accent = rgb(0.14, 0.39, 0.92);
  const border = rgb(0.84, 0.86, 0.9);
  const softBg = rgb(0.96, 0.97, 0.99);
  const fieldBg = rgb(0.985, 0.99, 1);

  // =========================================================================
  // Page 1: Client Intake Form + Service Estimate Table
  // =========================================================================
  const page1 = pdf.addPage([612, 792]);

  // Top Header Bar
  page1.drawRectangle({ x: 0, y: 726, width: 612, height: 66, color: accent });
  page1.drawText("NORTHSTAR STUDIO", { x: 42, y: 760, size: 11, font: bold, color: rgb(0.85, 0.91, 1) });
  page1.drawText("Client Intake Form & Service Estimate", {
    x: 42,
    y: 740,
    size: 16,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page1.drawText("REF #NS-2026-0418", { x: 468, y: 748, size: 10, font: bold, color: rgb(0.92, 0.95, 1) });

  // Section 1 heading
  page1.drawText("1. Client Details", { x: 42, y: 696, size: 12, font: bold, color: ink });
  page1.drawLine({ start: { x: 42, y: 690 }, end: { x: 570, y: 690 }, thickness: 0.75, color: border });

  // Full Name
  page1.drawText("Full Name", { x: 42, y: 672, size: 9, font: bold, color: muted });
  const fullNameField = form.createTextField("full_name");
  fullNameField.setText("Jordan Patel");
  fullNameField.addToPage(page1, {
    x: 42,
    y: 644,
    width: 248,
    height: 22,
    borderColor: border,
    backgroundColor: fieldBg,
    borderWidth: 1,
  });

  // Email Address
  page1.drawText("Email Address", { x: 314, y: 672, size: 9, font: bold, color: muted });
  const emailField = form.createTextField("email_address");
  emailField.setText("jordan.patel@example.com");
  emailField.addToPage(page1, {
    x: 314,
    y: 644,
    width: 256,
    height: 22,
    borderColor: border,
    backgroundColor: fieldBg,
    borderWidth: 1,
  });

  // Company
  page1.drawText("Company / Organization", { x: 42, y: 622, size: 9, font: bold, color: muted });
  const companyField = form.createTextField("company");
  companyField.setText("Meridian Labs Inc.");
  companyField.addToPage(page1, {
    x: 42,
    y: 594,
    width: 248,
    height: 22,
    borderColor: border,
    backgroundColor: fieldBg,
    borderWidth: 1,
  });

  // Plan Tier Dropdown
  page1.drawText("Plan Tier", { x: 314, y: 622, size: 9, font: bold, color: muted });
  const planDropdown = form.createDropdown("plan_tier");
  planDropdown.addOptions(["Starter", "Professional", "Enterprise"]);
  planDropdown.select("Professional");
  planDropdown.addToPage(page1, {
    x: 314,
    y: 594,
    width: 256,
    height: 22,
    borderColor: border,
    backgroundColor: fieldBg,
    borderWidth: 1,
  });

  // Billing Cycle Radio Group
  page1.drawText("Billing Cycle", { x: 42, y: 570, size: 9, font: bold, color: muted });
  const billingRadio = form.createRadioGroup("billing_cycle");
  billingRadio.addOptionToPage("Monthly", page1, {
    x: 42,
    y: 548,
    width: 14,
    height: 14,
    borderColor: border,
    backgroundColor: fieldBg,
    borderWidth: 1,
  });
  page1.drawText("Monthly", { x: 62, y: 551, size: 10, font, color: ink });

  billingRadio.addOptionToPage("Annual", page1, {
    x: 132,
    y: 548,
    width: 14,
    height: 14,
    borderColor: border,
    backgroundColor: fieldBg,
    borderWidth: 1,
  });
  page1.drawText("Annual (Save 15%)", { x: 152, y: 551, size: 10, font, color: ink });
  billingRadio.select("Annual");

  // Checkboxes
  page1.drawText("Confirmations", { x: 314, y: 570, size: 9, font: bold, color: muted });
  const agreeBox = form.createCheckBox("agree_to_terms");
  agreeBox.check();
  agreeBox.addToPage(page1, {
    x: 314,
    y: 548,
    width: 14,
    height: 14,
    borderColor: border,
    backgroundColor: fieldBg,
    borderWidth: 1,
  });
  page1.drawText("I agree to the service terms", { x: 334, y: 551, size: 10, font, color: ink });

  const updatesBox = form.createCheckBox("subscribe_updates");
  updatesBox.addToPage(page1, {
    x: 314,
    y: 526,
    width: 14,
    height: 14,
    borderColor: border,
    backgroundColor: fieldBg,
    borderWidth: 1,
  });
  page1.drawText("Send quarterly product updates", { x: 334, y: 529, size: 10, font, color: ink });

  // Project Notes (Multiline TextField)
  page1.drawText("Project Notes", { x: 42, y: 512, size: 9, font: bold, color: muted });
  const notesField = form.createTextField("project_notes");
  notesField.enableMultiline();
  notesField.setText("Initial onboarding sprint targeting Q2 launch with design system handoff.");
  notesField.addToPage(page1, {
    x: 42,
    y: 454,
    width: 528,
    height: 52,
    borderColor: border,
    backgroundColor: fieldBg,
    borderWidth: 1,
  });

  // Section 2: Structured Invoice Estimate Table (ideal for Table Extraction!)
  page1.drawText("2. Service Estimate Breakdown", { x: 42, y: 418, size: 12, font: bold, color: ink });
  page1.drawLine({ start: { x: 42, y: 412 }, end: { x: 570, y: 412 }, thickness: 0.75, color: border });

  const table1Headers = ["Service Item", "Hours", "Rate", "Subtotal"];
  const table1Rows = [
    ["UX Architecture & Audit", "16", "$150.00", "$2,400.00"],
    ["Design System Components", "24", "$140.00", "$3,360.00"],
    ["Frontend Implementation", "32", "$160.00", "$5,120.00"],
    ["QA & Accessibility Review", "8", "$125.00", "$1,000.00"],
    ["Estimated Total", "80", "-", "$11,880.00"],
  ];

  const colX1 = [50, 310, 400, 490];
  let rowY = 382;

  // Table header band
  page1.drawRectangle({
    x: 42,
    y: rowY - 6,
    width: 528,
    height: 24,
    color: softBg,
    borderColor: border,
    borderWidth: 0.75,
  });
  for (let c = 0; c < table1Headers.length; c += 1) {
    page1.drawText(table1Headers[c]!, { x: colX1[c]!, y: rowY + 2, size: 9.5, font: bold, color: ink });
  }

  for (let r = 0; r < table1Rows.length; r += 1) {
    rowY -= 26;
    const isTotal = r === table1Rows.length - 1;
    page1.drawRectangle({
      x: 42,
      y: rowY - 6,
      width: 528,
      height: 26,
      color: isTotal ? softBg : rgb(1, 1, 1),
      borderColor: border,
      borderWidth: 0.5,
    });
    const row = table1Rows[r]!;
    for (let c = 0; c < row.length; c += 1) {
      page1.drawText(row[c]!, {
        x: colX1[c]!,
        y: rowY + 3,
        size: 9.5,
        font: isTotal ? bold : font,
        color: isTotal ? accent : ink,
      });
    }
  }

  // Footer note on Page 1
  page1.drawText(
    "Tip: Try filling the fields above, highlighting line items in Annotate, or extracting this table to CSV/JSON.",
    {
      x: 42,
      y: 44,
      size: 8.5,
      font,
      color: muted,
    },
  );

  // =========================================================================
  // Page 2: Quarterly Usage & Cost Breakdown Table
  // =========================================================================
  const page2 = pdf.addPage([612, 792]);
  page2.drawText("NORTHSTAR STUDIO · PAGE 2", { x: 42, y: 744, size: 9, font: bold, color: accent });
  page2.drawText("Quarterly Infrastructure & Licensing Schedule", { x: 42, y: 722, size: 15, font: bold, color: ink });
  page2.drawLine({ start: { x: 42, y: 710 }, end: { x: 570, y: 710 }, thickness: 0.75, color: border });

  const table2Headers = ["Quarter", "Region", "Seats", "Usage (GB)", "Amount"];
  const table2Rows = [
    ["Q1 2026", "US-East", "25", "420", "$1,250.00"],
    ["Q2 2026", "US-East", "30", "510", "$1,480.00"],
    ["Q3 2026", "EU-West", "35", "640", "$1,720.00"],
    ["Q4 2026", "EU-West", "40", "790", "$1,990.00"],
    ["Annual Total", "All Regions", "130", "2,360", "$6,440.00"],
  ];

  const colX2 = [50, 155, 265, 355, 470];
  let rowY2 = 674;

  page2.drawRectangle({
    x: 42,
    y: rowY2 - 6,
    width: 528,
    height: 24,
    color: softBg,
    borderColor: border,
    borderWidth: 0.75,
  });
  for (let c = 0; c < table2Headers.length; c += 1) {
    page2.drawText(table2Headers[c]!, { x: colX2[c]!, y: rowY2 + 2, size: 9.5, font: bold, color: ink });
  }

  for (let r = 0; r < table2Rows.length; r += 1) {
    rowY2 -= 28;
    const isTotal = r === table2Rows.length - 1;
    page2.drawRectangle({
      x: 42,
      y: rowY2 - 6,
      width: 528,
      height: 28,
      color: isTotal ? softBg : rgb(1, 1, 1),
      borderColor: border,
      borderWidth: 0.5,
    });
    const row = table2Rows[r]!;
    for (let c = 0; c < row.length; c += 1) {
      page2.drawText(row[c]!, {
        x: colX2[c]!,
        y: rowY2 + 4,
        size: 9.5,
        font: isTotal ? bold : font,
        color: isTotal ? accent : ink,
      });
    }
  }

  // Review approval box on Page 2
  page2.drawText("Reviewer Sign-Off", { x: 42, y: 472, size: 11, font: bold, color: ink });
  page2.drawRectangle({ x: 42, y: 380, width: 528, height: 82, color: softBg, borderColor: border, borderWidth: 0.75 });
  page2.drawText("Reviewer Name", { x: 56, y: 440, size: 9, font: bold, color: muted });
  const reviewerField = form.createTextField("reviewer_name");
  reviewerField.addToPage(page2, {
    x: 56,
    y: 410,
    width: 240,
    height: 22,
    borderColor: border,
    backgroundColor: fieldBg,
    borderWidth: 1,
  });

  const approvedBox = form.createCheckBox("reviewer_approved");
  approvedBox.addToPage(page2, {
    x: 324,
    y: 414,
    width: 14,
    height: 14,
    borderColor: border,
    backgroundColor: fieldBg,
    borderWidth: 1,
  });
  page2.drawText("Approved for billing", { x: 344, y: 417, size: 10, font, color: ink });

  form.updateFieldAppearances(font);
  return pdf.save();
}

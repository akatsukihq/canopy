import { readToolFile } from "../../lib/tool-framework/media/fileBytes.ts";
import { enforcePageLimit, validatePdfInput } from "../../lib/tool-framework/media/pdfDocument.ts";
import { createOutputFilename, validatePdfSelection } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import {
  formatKeywordsList,
  formatPdfDateToInput,
  normalizeMetadataFields,
  parseDateSetting,
  parseKeywordsList,
  summarizeMetadataDiff,
  type MetadataFields,
  type PdfMetadataSettings,
} from "./metadata.ts";

export const run: ToolRun<PdfMetadataSettings> = async (ctx): Promise<ToolResult> => {
  const input = ctx.input.files[0];
  if (!input) {
    throw new ToolError("no-files", "Choose a PDF to edit metadata.", undefined, {
      messageRef: { key: "errors.noFiles" },
    });
  }

  const selection = validatePdfSelection([{ size: input.size }]);
  if (!selection.ok) throw new ToolError(selection.code, selection.message, undefined, selection.details);
  await validatePdfInput(input);

  ctx.signal.throwIfAborted();
  ctx.progress({
    completed: 0,
    total: 3,
    stage: "Reading PDF metadata",
    stageMessage: { key: "progress.readingPdf" },
  });

  const { PDFDocument, PDFName } = await import("pdf-lib");
  const sourceBytes = await readToolFile(input, ctx.signal);

  let pdf: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    pdf = await PDFDocument.load(sourceBytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
  } catch {
    throw new ToolError("malformed-pdf", "The PDF is malformed or unsupported.", undefined, {
      messageRef: { key: "media.pdf.malformedPdf" },
    });
  }

  const pageCount = pdf.getPageCount();
  enforcePageLimit(input, pageCount, false);

  const before: MetadataFields = {
    title: (pdf.getTitle() ?? "").trim(),
    author: (pdf.getAuthor() ?? "").trim(),
    subject: (pdf.getSubject() ?? "").trim(),
    keywords: formatKeywordsList(pdf.getKeywords()),
    creator: (pdf.getCreator() ?? "").trim(),
    producer: (pdf.getProducer() ?? "").trim(),
    creationDate: formatPdfDateToInput(pdf.getCreationDate()),
    modificationDate: formatPdfDateToInput(pdf.getModificationDate()),
  };

  ctx.signal.throwIfAborted();
  ctx.progress({
    completed: 1,
    total: 3,
    stage: ctx.settings.stripAll ? "Stripping metadata" : "Updating metadata",
    stageMessage: { key: ctx.settings.stripAll ? "progress.strippingMetadata" : "progress.updatingMetadata" },
  });

  const stripAll = ctx.settings.stripAll === true;
  const desired = normalizeMetadataFields(ctx.settings);

  if (stripAll) {
    pdf.setTitle("");
    pdf.setAuthor("");
    pdf.setSubject("");
    pdf.setKeywords([]);
    pdf.setCreator("");
    pdf.setProducer("");
    // Remove XMP Metadata stream and Info dictionary entries so hidden metadata is scrubbed.
    pdf.catalog.delete(PDFName.of("Metadata"));
    const infoDict = pdf.context.trailerInfo.Info;
    if (infoDict) {
      const resolved = pdf.context.lookup(infoDict);
      if (resolved && "delete" in resolved && typeof resolved.delete === "function") {
        for (const key of [
          "Title",
          "Author",
          "Subject",
          "Keywords",
          "Creator",
          "Producer",
          "CreationDate",
          "ModDate",
        ]) {
          resolved.delete(PDFName.of(key));
        }
      }
    }
  } else {
    pdf.setTitle(desired.title);
    pdf.setAuthor(desired.author);
    pdf.setSubject(desired.subject);
    pdf.setKeywords(parseKeywordsList(desired.keywords));
    pdf.setCreator(desired.creator);
    pdf.setProducer(desired.producer);

    const creationDate = parseDateSetting(desired.creationDate);
    if (creationDate) {
      pdf.setCreationDate(creationDate);
    } else if (!desired.creationDate && before.creationDate) {
      const infoDict = pdf.context.trailerInfo.Info;
      const resolved = infoDict ? pdf.context.lookup(infoDict) : undefined;
      if (resolved && "delete" in resolved && typeof resolved.delete === "function") {
        resolved.delete(PDFName.of("CreationDate"));
      }
    }

    const modificationDate = parseDateSetting(desired.modificationDate);
    if (modificationDate) {
      pdf.setModificationDate(modificationDate);
    } else if (!desired.modificationDate && before.modificationDate) {
      const infoDict = pdf.context.trailerInfo.Info;
      const resolved = infoDict ? pdf.context.lookup(infoDict) : undefined;
      if (resolved && "delete" in resolved && typeof resolved.delete === "function") {
        resolved.delete(PDFName.of("ModDate"));
      }
    }
  }

  ctx.signal.throwIfAborted();
  ctx.progress({
    completed: 2,
    total: 3,
    stage: "Saving PDF",
    stageMessage: { key: "progress.savingPdf" },
  });

  const bytes = await pdf.save({ updateFieldAppearances: false });
  const artifact = await ctx.writeArtifact({
    name: createOutputFilename(input.name, "pdf", stripAll ? "clean-metadata" : "metadata"),
    mime: "application/pdf",
    source: bytes,
  });

  const diff = summarizeMetadataDiff(before, desired, stripAll);

  return {
    render: "files",
    files: [artifact],
    inputBytes: input.size,
    outputBytes: artifact.size,
    stats: [
      {
        label: "Fields updated",
        labelMessage: { key: "stats.fieldsUpdated" },
        value: String(diff.updated),
      },
      {
        label: "Fields cleared",
        labelMessage: { key: "stats.fieldsCleared" },
        value: String(diff.cleared),
      },
      {
        label: "Pages",
        labelMessage: { key: "stats.pages" },
        value: String(pageCount),
      },
    ],
  };
};

export default run;

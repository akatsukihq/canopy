import { readToolFile } from "../../lib/tool-framework/media/fileBytes.ts";
import { enforcePageLimit, isPasswordError, validatePdfInput } from "../../lib/tool-framework/media/pdfDocument.ts";
import { createOutputFilename, validatePdfSelection } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { applyEditsToPdfBytes } from "./pdfForms.ts";
import { parseAnnotations, parseFormValues, type PdfEditorSettings } from "./plan.ts";

export const run: ToolRun<PdfEditorSettings> = async (ctx): Promise<ToolResult> => {
  const input = ctx.input.files[0];
  if (!input) {
    throw new ToolError("no-files", "Choose a PDF to edit.", undefined, {
      messageRef: { key: "errors.noFiles" },
    });
  }

  const selection = validatePdfSelection([{ size: input.size }]);
  if (!selection.ok) throw new ToolError(selection.code, selection.message, undefined, selection.details);
  await validatePdfInput(input);

  const formValues = parseFormValues(ctx.settings.formValuesJson);
  const annotations = parseAnnotations(ctx.settings.annotationsJson);
  const flattenForms = Boolean(ctx.settings.flattenForms);

  if (annotations.length === 0 && Object.keys(formValues).length === 0 && !flattenForms) {
    throw new ToolError(
      "no-edits",
      "Fill at least one form field, add an annotation, or enable flattening before exporting.",
      undefined,
      {
        messageRef: { key: "errors.noEdits" },
      },
    );
  }

  ctx.signal.throwIfAborted();
  const rawBytes = new Uint8Array(await readToolFile(input));

  let edited;
  try {
    edited = await applyEditsToPdfBytes(rawBytes, {
      formValues,
      annotations,
      flattenForms,
      signal: ctx.signal,
      onProgress(completed, total, stage) {
        const stageKey =
          stage === "Loading PDF"
            ? "progress.loadingPdf"
            : stage === "Saving edited PDF"
              ? "progress.savingPdf"
              : "progress.applyingEdits";
        ctx.progress({
          completed,
          total,
          stage,
          stageMessage: { key: stageKey },
        });
      },
    });
  } catch (error) {
    if (error instanceof ToolError) throw error;
    if (isPasswordError(error)) {
      throw new ToolError(
        "encrypted-pdf",
        "Encrypted or password-protected PDFs are not supported. Unlock the PDF first before editing.",
        undefined,
        {
          messageRef: { key: "media.pdf.encryptedPdf" },
        },
      );
    }
    throw new ToolError("malformed-pdf", "The PDF is malformed or unsupported.", undefined, {
      messageRef: { key: "media.pdf.malformedPdf" },
    });
  }

  enforcePageLimit(input, edited.pageCount, false);

  const artifact = await ctx.writeArtifact({
    name: createOutputFilename(input.name, "pdf", "edited"),
    mime: "application/pdf",
    source: edited.bytes,
  });

  return {
    render: "files",
    files: [artifact],
    inputBytes: input.size,
    outputBytes: artifact.size,
    stats: [
      {
        label: "Fields filled",
        labelMessage: { key: "stats.fieldsFilled" },
        value: String(edited.filledFieldCount),
      },
      {
        label: "Annotations",
        labelMessage: { key: "stats.annotations" },
        value: String(edited.annotationCount),
      },
      {
        label: "Pages edited",
        labelMessage: { key: "stats.pagesEdited" },
        value: `${edited.affectedPages.length} / ${edited.pageCount}`,
      },
      {
        label: "Form fields",
        labelMessage: { key: "stats.formState" },
        value: edited.flattened ? "Flattened" : "Editable",
      },
    ],
  };
};

export default run;

/**
 * Pre-run hooks for `pdf-editor`. Pure, React-free, zero media imports so
 * worker-only PDF dependencies stay off the main thread.
 */

import type { ToolPagesInspected, ToolValidate } from "../../lib/tool-framework/run.ts";
import { parseAnnotations, parseFormValues, type PdfEditorSettings } from "./plan.ts";

export const validate: ToolValidate<PdfEditorSettings> = (settings) => {
  const annotations = parseAnnotations(settings.annotationsJson);
  const formValues = parseFormValues(settings.formValuesJson);
  const hasFormEntries = Object.keys(formValues).length > 0;
  const flattenForms = Boolean(settings.flattenForms);

  if (annotations.length === 0 && !hasFormEntries && !flattenForms) {
    return {
      message: "Fill at least one form field, add an annotation, or enable flattening before exporting.",
      messageRef: { key: "errors.noEdits" },
    };
  }
  return null;
};

export const onPagesInspected: ToolPagesInspected<PdfEditorSettings> = () => ({
  formValuesJson: "{}",
  annotationsJson: "[]",
  flattenForms: false,
});

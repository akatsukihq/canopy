import type { ToolValidate } from "@/lib/tool-framework/run";

export type ComparePdfSettings = {
  readonly ignoreWhitespace: boolean;
  readonly includePageMarkers: boolean;
};

export const validate: ToolValidate<ComparePdfSettings> = (_settings, files) => {
  if (files.length === 1) {
    return {
      message: "Select a second PDF file to compare.",
      messageRef: { key: "readiness.secondPdfRequired" },
    };
  }
  if (files.length > 2) {
    return {
      message: "Select exactly two PDF files to compare.",
      messageRef: { key: "readiness.exactlyTwoPdfs" },
    };
  }
  return null;
};

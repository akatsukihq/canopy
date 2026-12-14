import type { ToolValidate } from "@/lib/tool-framework/run";

export type PdfToTextSettings = {
  readonly outputFormat: string;
  readonly includePageHeaders: boolean;
  readonly pageRange: string;
};

export const validate: ToolValidate<PdfToTextSettings> = (settings) => {
  const raw = settings.pageRange.trim().toLowerCase();
  if (!raw || raw === "all") return null;

  for (const rawPart of raw.split(",")) {
    const part = rawPart.trim();
    if (!part) {
      return {
        message: "Use page numbers such as 1-5, 8.",
        messageRef: { key: "readiness.invalidPageRange" },
      };
    }
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!match) {
      return {
        message: "Use page numbers such as 1-5, 8.",
        messageRef: { key: "readiness.invalidPageRange" },
      };
    }
    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);
    if (start < 1) {
      return {
        message: "Page numbers must start at 1 or higher.",
        messageRef: { key: "readiness.pageNumberMin" },
      };
    }
    if (start > end) {
      return {
        message: "Page ranges must run from lower to higher pages.",
        messageRef: { key: "readiness.reversedPageRange" },
      };
    }
  }

  return null;
};

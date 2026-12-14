import type { ToolValidate } from "../../lib/tool-framework/run.ts";
import { parseBlurRegions } from "./regions.ts";

type Settings = {
  readonly mode: string;
  readonly intensity: number;
  readonly fillColor: string;
  readonly outputFormat: string;
  readonly regionsJson: string;
};

export const validate: ToolValidate<Settings> = (settings, files) => {
  if (files.length === 0) return null;
  const regions = parseBlurRegions(settings.regionsJson);
  if (regions.length === 0) {
    return {
      message: "Drag on the image to draw at least one area to blur or redact.",
      messageRef: { key: "readiness.noRegions" },
    };
  }
  return null;
};

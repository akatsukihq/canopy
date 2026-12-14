import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { parseCodeScreenshotSettings, renderCodeCardSvg, type CodeScreenshotSettings } from "./renderer.ts";

type RawCodeScreenshotSettings = Omit<CodeScreenshotSettings, "padding"> & {
  readonly padding: string | number;
};

export const run: ToolRun<RawCodeScreenshotSettings> = (ctx): ToolResult => {
  const source = ctx.input.text;
  if (!source.trim()) {
    throw new ToolError(
      "empty-code",
      "Enter a code snippet to generate a screenshot.",
      "Paste code into the editor or pick a starter snippet.",
    );
  }

  const settings = parseCodeScreenshotSettings(ctx.settings);
  const rendered = renderCodeCardSvg(source, settings);

  return {
    render: "html",
    html: rendered.svg,
    downloadName: "code-screenshot.svg",
    stats: [
      { label: "Dimensions", value: `${rendered.width} × ${rendered.height}` },
      { label: "Lines", value: String(rendered.lineCount) },
      { label: "Language", value: rendered.detectedLanguage },
    ],
  };
};

export default run;

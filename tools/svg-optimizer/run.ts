import { formatBytes } from "../../utils/bytes.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import { optimizeSvgMarkup, parseSvgSettings, type SvgOptimizerSettings } from "./model.ts";

export const run: ToolRun<SvgOptimizerSettings> = (ctx): ToolResult => {
  const settings = parseSvgSettings(ctx.settings);
  const output = optimizeSvgMarkup(ctx.input.text, settings);
  const deltaSign = output.savedPercent > 0 ? "-" : output.savedPercent < 0 ? "+" : "";
  const deltaLabel = `${deltaSign}${Math.abs(output.savedPercent)}%`;

  return {
    render: "code",
    code: output.formattedOutput,
    language: output.outputLanguage,
    downloadName: output.downloadName,
    stats: [
      { label: "Original", value: formatBytes(output.originalBytes) },
      { label: "Optimized", value: formatBytes(output.optimizedBytes) },
      { label: "Savings", value: deltaLabel },
      { label: "Canvas", value: `${output.dimensions.width} × ${output.dimensions.height}` },
    ],
    artifacts: [
      {
        storage: "inline",
        name: "optimized.svg",
        mimeType: "image/svg+xml;charset=utf-8",
        content: output.optimizedSvg,
      },
    ],
  };
};

export default run;

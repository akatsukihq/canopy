import type { ToolResult } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import { parseLatexSettings, renderLatexExpression, type LatexEditorSettings } from "./model.ts";

export const run: ToolRun<LatexEditorSettings> = (ctx): ToolResult => {
  const settings = parseLatexSettings(ctx.settings);
  const rendered = renderLatexExpression(ctx.input.text, settings);

  return {
    render: "html",
    html: rendered.svg,
    downloadName: "equation.svg",
    stats: [
      { label: "Mode", value: settings.displayMode ? "Display" : "Inline" },
      { label: "Commands", value: String(rendered.commandCount) },
      { label: "Characters", value: String(ctx.input.text.trim().length) },
    ],
    artifacts: [
      {
        storage: "inline",
        name: "equation.mml",
        mimeType: "application/mathml+xml;charset=utf-8",
        content: rendered.mathml,
      },
    ],
  };
};

export default run;

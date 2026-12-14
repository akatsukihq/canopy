import type { ToolResult } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import { buildTailwindDocument, parseTailwindFiles } from "./files.ts";

export const run: ToolRun = (ctx): ToolResult => ({
  render: "html",
  html: buildTailwindDocument(parseTailwindFiles(ctx.input.text)),
  downloadName: "tailwind-playground.html",
  verdict: { level: "ok", label: "Tailwind preview is up to date." },
});

export default run;

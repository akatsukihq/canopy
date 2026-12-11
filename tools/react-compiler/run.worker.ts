import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { parseReactProject } from "./files.ts";
import { compileReactProject, formatDiagnosticsSummary } from "./transpile.ts";

export const run: ToolRun = (ctx): ToolResult => {
  const project = parseReactProject(ctx.input.text);
  let compiled;
  try {
    compiled = compileReactProject(project);
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ""}` : String(error);
    throw new ToolError("react-compile-error", detail, "Check your React code and try again.");
  }

  if (!compiled.ok) {
    const first = compiled.diagnostics[0];
    throw new ToolError(
      "react-compile-error",
      formatDiagnosticsSummary(compiled.diagnostics),
      `Fix the error in ${first?.file ?? "App.tsx"} and run again.`,
    );
  }

  return {
    render: "html",
    html: compiled.html,
    downloadName: "react-app.html",
    verdict: { level: "ok", label: "Your React app is running in the preview." },
  };
};

export default run;

import type { ToolResult } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import { generateCodeFromCurl } from "./generators.ts";
import { parseCurlCommand } from "../../lib/devtools/shared/curl.ts";

type Settings = {
  readonly target: string;
};

export const run: ToolRun<Settings> = (ctx): ToolResult => {
  ctx.signal.throwIfAborted();

  const parsed = parseCurlCommand(ctx.input.text);
  const generated = generateCodeFromCurl(parsed, ctx.settings.target);

  const stats = [
    { label: "Target", value: generated.targetLabel },
    { label: "Method", value: parsed.method },
    { label: "Headers", value: String(parsed.headers.length + (parsed.auth ? 1 : 0)) },
  ];

  return {
    render: "code",
    code: generated.code,
    language: generated.language,
    downloadName: generated.downloadName,
    stats,
  };
};

export default run;

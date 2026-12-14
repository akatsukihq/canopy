import type { ToolResult, ToolValidationIssue } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import { parseOpenApiDocument } from "./openapi.ts";

type Settings = Record<string, never>;

export const run: ToolRun<Settings> = (ctx): ToolResult => {
  ctx.signal.throwIfAborted();

  const doc = parseOpenApiDocument(ctx.input.text);
  const errorCount = doc.issues.filter((issue) => issue.isError).length;
  const warningCount = doc.issues.length - errorCount;

  const issues: ToolValidationIssue[] = doc.issues.map((issue) => ({
    message: `[${issue.path}] ${issue.message}`,
    target: "input",
  }));

  const verdict =
    errorCount > 0
      ? {
          level: "error" as const,
          label: `${errorCount} validation ${errorCount === 1 ? "error" : "errors"} found`,
          detail:
            warningCount > 0
              ? `Also found ${warningCount} ${warningCount === 1 ? "warning" : "warnings"} across ${doc.endpoints.length} endpoints.`
              : `Parsed ${doc.endpoints.length} endpoints from ${doc.formatLabel}.`,
        }
      : warningCount > 0
        ? {
            level: "warn" as const,
            label: `Valid with ${warningCount} ${warningCount === 1 ? "warning" : "warnings"}`,
            detail: `${doc.title} v${doc.version} · ${doc.endpoints.length} endpoints ready to browse.`,
          }
        : {
            level: "ok" as const,
            label: `Valid ${doc.formatLabel} specification`,
            detail: `${doc.title} v${doc.version} · ${doc.endpoints.length} endpoints parsed with zero issues.`,
          };

  const tagSet = new Set(doc.endpoints.flatMap((ep) => ep.tags));

  return {
    render: "code",
    code: JSON.stringify(doc, null, 2),
    language: "json",
    downloadName: "openapi-summary.json",
    verdict,
    issues,
    stats: [
      { label: "Spec", value: `${doc.formatLabel} (${doc.specVersion})` },
      { label: "Endpoints", value: String(doc.endpoints.length) },
      { label: "Tags", value: String(tagSet.size) },
      { label: "Schemas", value: String(doc.schemaCount) },
      { label: "Issues", value: String(doc.issues.length) },
    ],
  };
};

export default run;

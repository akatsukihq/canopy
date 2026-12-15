import type { ToolResult } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import { EXPORT_TARGETS, generateCode, generateDbml, generateErdSvg, type ExportTarget } from "./generators.ts";
import { parseSchema, type ParseFormatOption } from "./parsers.ts";
import { lintSchema } from "./schemaModel.ts";

export interface ErdStudioSettings {
  readonly inputFormat?: ParseFormatOption;
  readonly exportTarget?: ExportTarget;
}

function toInputFormat(value: unknown): ParseFormatOption {
  if (value === "sql" || value === "dbml" || value === "prisma") return value;
  return "auto";
}

function toExportTarget(value: unknown): ExportTarget {
  if (typeof value === "string" && EXPORT_TARGETS.some((t) => t.id === value)) {
    return value as ExportTarget;
  }
  return "postgresql";
}

export const run: ToolRun<ErdStudioSettings> = (ctx): ToolResult => {
  const formatOption = toInputFormat(ctx.settings?.inputFormat);
  const target = toExportTarget(ctx.settings?.exportTarget);
  const targetMeta = EXPORT_TARGETS.find((t) => t.id === target) ?? EXPORT_TARGETS[0];

  const parsed = parseSchema(ctx.input.text, formatOption);
  const lintIssues = lintSchema(parsed.graph);

  const tableCount = parsed.graph.tables.length;
  const columnCount = parsed.graph.tables.reduce((sum, t) => sum + t.columns.length, 0);
  const relationCount = parsed.graph.relations.length;
  const errorCount = lintIssues.filter((i) => i.severity === "error").length;
  const warningCount = lintIssues.length;

  const generated = generateCode(parsed.graph, target);
  const dbml = generateDbml(parsed.graph);
  const svg = generateErdSvg(parsed.graph);

  const verdict =
    tableCount === 0
      ? {
          level: "warn" as const,
          label: "No tables found in schema input.",
          detail: "Paste SQL DDL (CREATE TABLE), DBML (Table ...), or Prisma (model ...) to build an ERD.",
        }
      : errorCount > 0
        ? {
            level: "error" as const,
            label: `Parsed ${tableCount} tables with ${errorCount} schema ${errorCount === 1 ? "error" : "errors"} and ${warningCount - errorCount} ${warningCount - errorCount === 1 ? "warning" : "warnings"}.`,
            detail: lintIssues
              .slice(0, 3)
              .map((i) => i.message)
              .join(" "),
          }
        : warningCount > 0
          ? {
              level: "warn" as const,
              label: `Parsed ${tableCount} tables and ${relationCount} relationships with ${warningCount} lint ${warningCount === 1 ? "warning" : "warnings"}.`,
              detail: lintIssues
                .slice(0, 3)
                .map((i) => i.message)
                .join(" "),
            }
          : {
              level: "ok" as const,
              label: `Schema is valid: ${tableCount} tables, ${columnCount} columns, and ${relationCount} relationships with 0 lint warnings.`,
              detail: `Detected ${parsed.format.toUpperCase()} source and generated ${targetMeta.label} output.`,
            };

  return {
    render: "code",
    code: generated,
    language: targetMeta.highlightLanguage,
    downloadName: targetMeta.fileName,
    verdict,
    stats: [
      { label: "Tables", value: String(tableCount) },
      { label: "Columns", value: String(columnCount) },
      { label: "Relationships", value: String(relationCount) },
      { label: "Lint Issues", value: String(warningCount) },
      { label: "Format", value: parsed.format.toUpperCase() },
    ],
    artifacts: [
      {
        storage: "inline",
        name: "schema.dbml",
        mimeType: "text/plain;charset=utf-8",
        content: dbml,
      },
      {
        storage: "inline",
        name: "erd-diagram.svg",
        mimeType: "image/svg+xml;charset=utf-8",
        content: svg,
      },
    ],
  };
};

export default run;

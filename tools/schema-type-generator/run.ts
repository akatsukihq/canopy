import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { generateCode, resolveGeneratorOptions } from "./generators.ts";
import {
  computeSchemaStats,
  getInputFormatMeta,
  getOutputTargetMeta,
  OUTPUT_TARGETS,
  type DrizzleDialect,
  type InputFormatOption,
  type NamingStyle,
  type OptionalityMode,
  type OutputTarget,
  type TypeScriptStyle,
} from "./ir.ts";
import { parseInput } from "./parsers.ts";

export interface SchemaTypeGeneratorSettings {
  readonly inputFormat?: InputFormatOption;
  readonly target?: OutputTarget;
  readonly rootName?: string;
  readonly namingStyle?: NamingStyle;
  readonly optionality?: OptionalityMode;
  readonly tsStyle?: TypeScriptStyle;
  readonly readonly?: boolean;
  readonly exportKeyword?: boolean;
  readonly drizzleDialect?: DrizzleDialect;
}

function toInputFormatOption(value: unknown): InputFormatOption {
  if (value === "json" || value === "json-schema" || value === "openapi" || value === "sql") {
    return value;
  }
  return "auto";
}

function toOutputTarget(value: unknown): OutputTarget {
  if (typeof value === "string" && OUTPUT_TARGETS.some((t) => t.id === value)) {
    return value as OutputTarget;
  }
  return "typescript";
}

export const run: ToolRun<SchemaTypeGeneratorSettings> = (ctx): ToolResult => {
  const inputFormat = toInputFormatOption(ctx.settings?.inputFormat);
  const target = toOutputTarget(ctx.settings?.target);
  const options = resolveGeneratorOptions({
    rootName: typeof ctx.settings?.rootName === "string" ? ctx.settings.rootName : undefined,
    namingStyle: ctx.settings?.namingStyle,
    optionality: ctx.settings?.optionality,
    tsStyle: ctx.settings?.tsStyle,
    readonly: typeof ctx.settings?.readonly === "boolean" ? ctx.settings.readonly : undefined,
    exportKeyword: typeof ctx.settings?.exportKeyword === "boolean" ? ctx.settings.exportKeyword : undefined,
    drizzleDialect: ctx.settings?.drizzleDialect,
  });

  const parsed = parseInput(ctx.input.text, inputFormat, options.rootName);
  if (!parsed.ok) {
    throw new ToolError(
      "invalid_input",
      parsed.error.message,
      "Check the highlighted line for syntax errors or switch the input format selector.",
      parsed.error.line
        ? { line: parsed.error.line, ...(parsed.error.column ? { column: parsed.error.column } : {}) }
        : undefined,
    );
  }

  const code = generateCode(parsed.ir, target, options);
  const stats = computeSchemaStats(parsed.ir);
  const targetMeta = getOutputTargetMeta(target);
  const formatMeta = getInputFormatMeta(parsed.format);

  return {
    render: "code",
    code,
    language: targetMeta.highlightLanguage,
    downloadName: targetMeta.downloadName,
    verdict: {
      level: parsed.ir.warnings.length > 0 ? "warn" : "ok",
      label: `Generated ${targetMeta.label} from ${formatMeta.label} (${stats.entityCount} ${stats.entityCount === 1 ? "entity" : "entities"}, ${stats.fieldCount} ${stats.fieldCount === 1 ? "field" : "fields"}).`,
      ...(parsed.ir.warnings.length > 0 ? { detail: parsed.ir.warnings.slice(0, 3).join(" ") } : {}),
    },
    stats: [
      { label: "Detected Format", value: formatMeta.shortLabel },
      { label: "Target", value: targetMeta.label },
      { label: "Entities", value: String(stats.entityCount) },
      { label: "Fields", value: String(stats.fieldCount) },
    ],
  };
};

export default run;

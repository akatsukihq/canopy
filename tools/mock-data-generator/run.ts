import type { ToolResult } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import { EXPORT_FORMATS, exportDataset, type ExportFormat, type SqlDialect } from "./exporters.ts";
import { generateDataset } from "./generator.ts";
import { importSchemaFromSource } from "./importSchema.ts";
import { cloneSchema, getPresetById } from "./presets.ts";
import { normalizeSchema, type MockSchema } from "./schema.ts";

export interface MockDataGeneratorSettings {
  readonly preset?: string;
  readonly seed?: string;
  readonly exportFormat?: ExportFormat;
  readonly sqlDialect?: SqlDialect;
}

function toExportFormat(value: unknown): ExportFormat {
  if (typeof value === "string" && EXPORT_FORMATS.some((f) => f.id === value)) {
    return value as ExportFormat;
  }
  return "json";
}

function toSqlDialect(value: unknown): SqlDialect {
  if (value === "postgresql" || value === "sqlite" || value === "mysql") {
    return value;
  }
  return "postgresql";
}

function resolveSchema(inputText: string, settings?: MockDataGeneratorSettings): MockSchema {
  const trimmed = inputText.trim();
  const seedOverride = typeof settings?.seed === "string" && settings.seed.trim() ? settings.seed.trim() : undefined;

  if (trimmed) {
    // 1. Try canonical MockSchema JSON first
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        const normalized = normalizeSchema(parsed);
        if (normalized) {
          return seedOverride ? { ...normalized, seed: seedOverride } : normalized;
        }
      } catch {
        // Fall through to SQL/Prisma/JSON importer
      }
    }
    // 2. Try SQL DDL, Prisma, or JSON sample import
    const imported = importSchemaFromSource(trimmed, "auto");
    if (imported.ok) {
      return {
        seed: seedOverride ?? "canopy-2026",
        tables: imported.tables,
      };
    }
  }

  const preset = cloneSchema(getPresetById(settings?.preset).schema);
  return seedOverride ? { ...preset, seed: seedOverride } : preset;
}

export const run: ToolRun<MockDataGeneratorSettings> = (ctx): ToolResult => {
  const format = toExportFormat(ctx.settings?.exportFormat);
  const dialect = toSqlDialect(ctx.settings?.sqlDialect);
  const schema = resolveSchema(ctx.input.text, ctx.settings);
  const dataset = generateDataset(schema);

  const exported = exportDataset(dataset, schema, {
    format,
    dialect,
    scope: "all",
    prettyJson: true,
  });

  const sqlSnapshot = exportDataset(dataset, schema, {
    format: "sql",
    dialect,
    scope: "all",
  });

  const columnCount = schema.tables.reduce((sum, t) => sum + t.columns.length, 0);

  return {
    render: "code",
    code: exported.content,
    language: exported.language,
    downloadName: exported.fileName,
    verdict:
      dataset.warnings.length > 0
        ? {
            level: "warn",
            label: `Generated ${dataset.totalRows.toLocaleString()} rows across ${dataset.tables.length} ${dataset.tables.length === 1 ? "table" : "tables"} with ${dataset.warnings.length} ${dataset.warnings.length === 1 ? "warning" : "warnings"}.`,
            detail: dataset.warnings.slice(0, 2).join(" "),
          }
        : {
            level: "ok",
            label: `Generated ${dataset.totalRows.toLocaleString()} deterministic rows across ${dataset.tables.length} ${dataset.tables.length === 1 ? "table" : "tables"} (seed: ${dataset.seed}).`,
            detail: `Exported as ${format.toUpperCase()} in ${dataset.durationMs} ms.`,
          },
    stats: [
      { label: "Tables", value: String(dataset.tables.length) },
      { label: "Columns", value: String(columnCount) },
      { label: "Total Rows", value: dataset.totalRows.toLocaleString() },
      { label: "Seed", value: dataset.seed },
    ],
    artifacts: [
      {
        storage: "inline",
        name: sqlSnapshot.fileName,
        mimeType: sqlSnapshot.mimeType,
        content: sqlSnapshot.content,
      },
    ],
  };
};

export default run;

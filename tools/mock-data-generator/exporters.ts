/**
 * Multi-format dataset exporters for Mock Data Generator:
 * JSON, NDJSON, CSV, TSV, SQL (PostgreSQL / SQLite / MySQL), and TypeScript Fixtures.
 * Pure TypeScript module with preview-row capping for responsive UI rendering on 50k+ rows.
 */
import {
  parseFkTarget,
  resolveColumnValueKind,
  topologicalSortTables,
  type CellValue,
  type ColumnSpec,
  type ColumnValueKind,
  type GeneratedDataset,
  type GeneratedRow,
  type GeneratedTable,
  type MockSchema,
  type TableSpec,
} from "./schema.ts";

export type ExportFormat = "json" | "ndjson" | "csv" | "tsv" | "sql" | "typescript" | "sqlite";
export type SqlDialect = "postgresql" | "sqlite" | "mysql";
export type ExportScope = "all" | "selected";

export interface ExportOptions {
  readonly format: ExportFormat;
  readonly dialect?: SqlDialect;
  readonly scope?: ExportScope;
  readonly selectedTableName?: string;
  readonly prettyJson?: boolean;
  readonly maxRowsPerTable?: number;
}

export interface ExportOutput {
  readonly content: string;
  readonly language: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly truncated: boolean;
  readonly previewRowsShown: number;
  readonly totalRows: number;
}

export const EXPORT_FORMATS: readonly {
  readonly id: ExportFormat;
  readonly label: string;
  readonly ext: string;
  readonly language: string;
  readonly supportsAllTables: boolean;
}[] = [
  { id: "json", label: "JSON", ext: "json", language: "json", supportsAllTables: true },
  { id: "ndjson", label: "NDJSON", ext: "ndjson", language: "json", supportsAllTables: true },
  { id: "csv", label: "CSV", ext: "csv", language: "csv", supportsAllTables: false },
  { id: "tsv", label: "TSV", ext: "tsv", language: "tsv", supportsAllTables: false },
  { id: "sql", label: "SQL (CREATE + INSERT)", ext: "sql", language: "sql", supportsAllTables: true },
  { id: "typescript", label: "TypeScript Fixtures", ext: "ts", language: "typescript", supportsAllTables: true },
  { id: "sqlite", label: "SQLite Database (.sqlite)", ext: "sqlite", language: "sql", supportsAllTables: true },
] as const;

export function quoteSqlIdent(name: string, dialect: SqlDialect): string {
  if (dialect === "mysql") {
    return `\`${name.replaceAll("`", "``")}\``;
  }
  return `"${name.replaceAll('"', '""')}"`;
}

export function formatSqlLiteral(value: CellValue, dialect: SqlDialect): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") {
    if (dialect === "postgresql") return value ? "TRUE" : "FALSE";
    return value ? "1" : "0";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "NULL";
  }
  const escaped = value.replaceAll("'", "''");
  if (dialect === "mysql") {
    return `'${escaped.replaceAll("\\", "\\\\")}'`;
  }
  return `'${escaped}'`;
}

function sqlTypeForColumn(col: ColumnSpec, kind: ColumnValueKind, dialect: SqlDialect): string {
  if (col.generator === "uuid") {
    if (dialect === "postgresql") return "UUID";
    if (dialect === "mysql") return "CHAR(36)";
    return "TEXT";
  }
  if (col.generator === "ulid") {
    if (dialect === "mysql") return "CHAR(26)";
    return "TEXT";
  }
  if (kind === "integer") {
    if (dialect === "mysql") return "INT";
    return "INTEGER";
  }
  if (kind === "decimal") {
    if (dialect === "postgresql") return "NUMERIC(12, 2)";
    if (dialect === "mysql") return "DECIMAL(12, 2)";
    return "REAL";
  }
  if (kind === "boolean") {
    if (dialect === "postgresql") return "BOOLEAN";
    if (dialect === "mysql") return "TINYINT(1)";
    return "INTEGER";
  }
  if (kind === "datetime") {
    const isDateOnly = col.options.toLowerCase().includes("date");
    if (dialect === "postgresql") return isDateOnly ? "DATE" : "TIMESTAMPTZ";
    if (dialect === "mysql") return isDateOnly ? "DATE" : "DATETIME";
    return "TEXT";
  }
  if (dialect === "mysql") {
    if (col.generator === "paragraph" || col.generator === "sentence") return "TEXT";
    return "VARCHAR(255)";
  }
  return "TEXT";
}

function csvEscapeCell(value: CellValue): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

function tsvEscapeCell(value: CellValue): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\t/g, " ").replace(/\r?\n/g, " ");
}

function toPascalCase(name: string): string {
  return (
    name
      .split(/[^a-zA-Z0-9]+/)
      .filter(Boolean)
      .map((part) => part[0].toUpperCase() + part.slice(1))
      .join("") || "Record"
  );
}

function toCamelCase(name: string): string {
  const pascal = toPascalCase(name);
  return pascal[0].toLowerCase() + pascal.slice(1);
}

function tsTypeForColumn(col: ColumnSpec, allTables: readonly TableSpec[]): string {
  const nullable = col.nullPercent > 0 && !col.primaryKey ? " | null" : "";
  if (col.generator === "weighted_enum") {
    const parts = col.options
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((part) => {
        const idx = part.lastIndexOf(":");
        return idx > 0 && /^\d+(\.\d+)?$/.test(part.slice(idx + 1).trim()) ? part.slice(0, idx).trim() : part;
      });
    if (parts.length > 0) {
      const uniqueParts = [...new Set(parts)];
      const allInts = uniqueParts.every((p) => /^-?\d+$/.test(p));
      const union = allInts ? uniqueParts.join(" | ") : uniqueParts.map((p) => JSON.stringify(p)).join(" | ");
      return `${union}${nullable}`;
    }
  }
  const kind = resolveColumnValueKind(col, allTables);
  const base = kind === "integer" || kind === "decimal" ? "number" : kind === "boolean" ? "boolean" : "string";
  return `${base}${nullable}`;
}

function selectTargetTables(
  dataset: GeneratedDataset,
  scope: ExportScope,
  selectedTableName?: string,
  forceSingle = false,
): readonly GeneratedTable[] {
  if (forceSingle || scope === "selected" || dataset.tables.length === 1) {
    const found =
      (selectedTableName
        ? dataset.tables.find((t) => t.tableName.toLowerCase() === selectedTableName.toLowerCase())
        : undefined) ?? dataset.tables[0];
    return found ? [found] : [];
  }
  return dataset.tables;
}

function sliceRows(
  rows: readonly GeneratedRow[],
  maxRows?: number,
): {
  rows: readonly GeneratedRow[];
  truncated: boolean;
} {
  if (maxRows !== undefined && rows.length > maxRows) {
    return { rows: rows.slice(0, maxRows), truncated: true };
  }
  return { rows, truncated: false };
}

/** Builds CREATE TABLE DDL for a single table in the requested SQL dialect. */
export function buildCreateTableSql(table: TableSpec, allTables: readonly TableSpec[], dialect: SqlDialect): string {
  const lines: string[] = [];
  const tableNames = new Set(allTables.map((t) => t.name.toLowerCase()));
  const fkClauses: string[] = [];

  for (const col of table.columns) {
    const kind = resolveColumnValueKind(col, allTables);
    const sqlType = sqlTypeForColumn(col, kind, dialect);
    const constraints: string[] = [];
    if (col.primaryKey) {
      constraints.push("PRIMARY KEY");
    } else {
      if (col.nullPercent === 0) constraints.push("NOT NULL");
      if (col.unique) constraints.push("UNIQUE");
    }
    const colDef = `  ${quoteSqlIdent(col.name, dialect)} ${sqlType}${constraints.length ? ` ${constraints.join(" ")}` : ""}`;
    lines.push(colDef);

    if (col.generator === "foreign_key") {
      const target = parseFkTarget(col.options, col.fkDistribution);
      if (target && tableNames.has(target.table.toLowerCase())) {
        fkClauses.push(
          `  FOREIGN KEY (${quoteSqlIdent(col.name, dialect)}) REFERENCES ${quoteSqlIdent(target.table, dialect)} (${quoteSqlIdent(target.column, dialect)})`,
        );
      }
    }
  }

  const allDefs = [...lines, ...fkClauses];
  return `CREATE TABLE ${quoteSqlIdent(table.name, dialect)} (\n${allDefs.join(",\n")}\n);`;
}

export function exportAsCsv(
  table: GeneratedTable,
  maxRows?: number,
): { content: string; truncated: boolean; shown: number } {
  const { rows, truncated } = sliceRows(table.rows, maxRows);
  const header = table.columns.map((c) => csvEscapeCell(c.name)).join(",");
  const lines = new Array<string>(rows.length + 1);
  lines[0] = header;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const cells = new Array<string>(table.columns.length);
    for (let c = 0; c < table.columns.length; c++) {
      cells[c] = csvEscapeCell(row[table.columns[c].name] ?? null);
    }
    lines[i + 1] = cells.join(",");
  }
  return { content: lines.join("\n"), truncated, shown: rows.length };
}

export function exportAsTsv(
  table: GeneratedTable,
  maxRows?: number,
): { content: string; truncated: boolean; shown: number } {
  const { rows, truncated } = sliceRows(table.rows, maxRows);
  const header = table.columns.map((c) => tsvEscapeCell(c.name)).join("\t");
  const lines = new Array<string>(rows.length + 1);
  lines[0] = header;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const cells = new Array<string>(table.columns.length);
    for (let c = 0; c < table.columns.length; c++) {
      cells[c] = tsvEscapeCell(row[table.columns[c].name] ?? null);
    }
    lines[i + 1] = cells.join("\t");
  }
  return { content: lines.join("\n"), truncated, shown: rows.length };
}

export function exportAsJson(
  tables: readonly GeneratedTable[],
  pretty = true,
  maxRowsPerTable?: number,
): { content: string; truncated: boolean; shown: number } {
  let truncated = false;
  let shown = 0;
  const indent = pretty ? 2 : undefined;

  if (tables.length === 1) {
    const sliced = sliceRows(tables[0].rows, maxRowsPerTable);
    truncated = sliced.truncated;
    shown = sliced.rows.length;
    return { content: JSON.stringify(sliced.rows, null, indent), truncated, shown };
  }

  const out: Record<string, readonly GeneratedRow[]> = {};
  for (const tbl of tables) {
    const sliced = sliceRows(tbl.rows, maxRowsPerTable);
    if (sliced.truncated) truncated = true;
    shown += sliced.rows.length;
    out[tbl.tableName] = sliced.rows;
  }
  return { content: JSON.stringify(out, null, indent), truncated, shown };
}

export function exportAsNdjson(
  tables: readonly GeneratedTable[],
  maxRowsPerTable?: number,
): { content: string; truncated: boolean; shown: number } {
  const lines: string[] = [];
  let truncated = false;
  let shown = 0;
  const multi = tables.length > 1;

  for (const tbl of tables) {
    const sliced = sliceRows(tbl.rows, maxRowsPerTable);
    if (sliced.truncated) truncated = true;
    shown += sliced.rows.length;
    for (let i = 0; i < sliced.rows.length; i++) {
      const payload = multi ? { _table: tbl.tableName, ...sliced.rows[i] } : sliced.rows[i];
      lines.push(JSON.stringify(payload));
    }
  }
  return { content: lines.join("\n"), truncated, shown };
}

export function exportAsSql(
  tables: readonly GeneratedTable[],
  schema: MockSchema,
  dialect: SqlDialect = "postgresql",
  maxRowsPerTable?: number,
): { content: string; truncated: boolean; shown: number } {
  const selectedNames = new Set(tables.map((t) => t.tableName.toLowerCase()));
  const { ordered } = topologicalSortTables(schema.tables.filter((t) => selectedNames.has(t.name.toLowerCase())));
  const generatedMap = new Map(tables.map((t) => [t.tableName.toLowerCase(), t]));

  const sections: string[] = [`-- Generated by Mock Data Generator (seed: ${schema.seed}, dialect: ${dialect})`];
  if (dialect === "sqlite") {
    sections.push("PRAGMA foreign_keys = ON;");
  }

  let truncated = false;
  let shown = 0;
  const batchSize = 50;

  for (const tableSpec of ordered) {
    sections.push(buildCreateTableSql(tableSpec, schema.tables, dialect));
    const genTable = generatedMap.get(tableSpec.name.toLowerCase());
    if (!genTable || genTable.rows.length === 0) continue;

    const sliced = sliceRows(genTable.rows, maxRowsPerTable);
    if (sliced.truncated) truncated = true;
    shown += sliced.rows.length;

    const colNames = tableSpec.columns.map((c) => quoteSqlIdent(c.name, dialect)).join(", ");
    const tableIdent = quoteSqlIdent(tableSpec.name, dialect);

    for (let offset = 0; offset < sliced.rows.length; offset += batchSize) {
      const chunk = sliced.rows.slice(offset, offset + batchSize);
      const valueTuples = chunk.map((row) => {
        const vals = tableSpec.columns.map((col) => formatSqlLiteral(row[col.name] ?? null, dialect));
        return `  (${vals.join(", ")})`;
      });
      sections.push(`INSERT INTO ${tableIdent} (${colNames}) VALUES\n${valueTuples.join(",\n")};`);
    }
  }

  return { content: sections.join("\n\n"), truncated, shown };
}

export function exportAsTypeScript(
  tables: readonly GeneratedTable[],
  schema: MockSchema,
  maxRowsPerTable?: number,
): { content: string; truncated: boolean; shown: number } {
  const blocks: string[] = [`// Deterministic test fixtures (seed: ${schema.seed})`];
  let truncated = false;
  let shown = 0;

  const exportedConstNames: { tableName: string; constName: string }[] = [];

  for (const tbl of tables) {
    const typeName = `${toPascalCase(tbl.tableName)}Record`;
    const constName = toCamelCase(tbl.tableName);
    exportedConstNames.push({ tableName: tbl.tableName, constName });

    const fieldLines = tbl.columns.map((col) => `  readonly ${col.name}: ${tsTypeForColumn(col, schema.tables)};`);
    blocks.push(`export interface ${typeName} {\n${fieldLines.join("\n")}\n}`);

    const sliced = sliceRows(tbl.rows, maxRowsPerTable);
    if (sliced.truncated) truncated = true;
    shown += sliced.rows.length;

    const serialized = JSON.stringify(sliced.rows, null, 2);
    blocks.push(`export const ${constName}: readonly ${typeName}[] = ${serialized};`);
  }

  if (exportedConstNames.length > 1) {
    const entries = exportedConstNames
      .map(({ tableName, constName }) =>
        tableName === constName ? `  ${constName},` : `  ${tableName}: ${constName},`,
      )
      .join("\n");
    blocks.push(`export const mockDataset = {\n${entries}\n} as const;`);
  }

  return { content: blocks.join("\n\n"), truncated, shown };
}

/** Unified exporter returning formatted text, metadata, and truncation info. */
export function exportDataset(dataset: GeneratedDataset, schema: MockSchema, options: ExportOptions): ExportOutput {
  const dialect = options.dialect ?? "postgresql";
  const scope: ExportScope = options.scope ?? "all";
  const prettyJson = options.prettyJson ?? true;
  const maxRows = options.maxRowsPerTable;

  const singleOnly = options.format === "csv" || options.format === "tsv";
  const targets = selectTargetTables(
    dataset,
    options.format === "sqlite" ? "all" : scope,
    options.selectedTableName,
    singleOnly,
  );
  const totalRows = targets.reduce((sum, t) => sum + t.rows.length, 0);
  const baseName = targets.length === 1 ? targets[0].tableName : "mock-dataset";

  if (targets.length === 0) {
    return {
      content: "",
      language: "json",
      fileName: "mock-dataset.json",
      mimeType: "application/json;charset=utf-8",
      truncated: false,
      previewRowsShown: 0,
      totalRows: 0,
    };
  }

  switch (options.format) {
    case "json": {
      const res = exportAsJson(targets, prettyJson, maxRows);
      return {
        content: res.content,
        language: "json",
        fileName: `${baseName}.json`,
        mimeType: "application/json;charset=utf-8",
        truncated: res.truncated,
        previewRowsShown: res.shown,
        totalRows,
      };
    }
    case "ndjson": {
      const res = exportAsNdjson(targets, maxRows);
      return {
        content: res.content,
        language: "json",
        fileName: `${baseName}.ndjson`,
        mimeType: "application/x-ndjson;charset=utf-8",
        truncated: res.truncated,
        previewRowsShown: res.shown,
        totalRows,
      };
    }
    case "csv": {
      const res = exportAsCsv(targets[0], maxRows);
      return {
        content: res.content,
        language: "csv",
        fileName: `${targets[0].tableName}.csv`,
        mimeType: "text/csv;charset=utf-8",
        truncated: res.truncated,
        previewRowsShown: res.shown,
        totalRows,
      };
    }
    case "tsv": {
      const res = exportAsTsv(targets[0], maxRows);
      return {
        content: res.content,
        language: "tsv",
        fileName: `${targets[0].tableName}.tsv`,
        mimeType: "text/tab-separated-values;charset=utf-8",
        truncated: res.truncated,
        previewRowsShown: res.shown,
        totalRows,
      };
    }
    case "sql": {
      const res = exportAsSql(targets, schema, dialect, maxRows);
      return {
        content: res.content,
        language: "sql",
        fileName: `${baseName}.${dialect}.sql`,
        mimeType: "text/sql;charset=utf-8",
        truncated: res.truncated,
        previewRowsShown: res.shown,
        totalRows,
      };
    }
    case "typescript": {
      const res = exportAsTypeScript(targets, schema, maxRows);
      return {
        content: res.content,
        language: "typescript",
        fileName: `${baseName}.fixtures.ts`,
        mimeType: "text/typescript;charset=utf-8",
        truncated: res.truncated,
        previewRowsShown: res.shown,
        totalRows,
      };
    }
    case "sqlite": {
      const res = exportAsSql(targets, schema, "sqlite", maxRows ?? 15);
      return {
        content: res.content,
        language: "sql",
        fileName: `${baseName}.sqlite`,
        mimeType: "application/x-sqlite3",
        truncated: res.truncated,
        previewRowsShown: res.shown,
        totalRows,
      };
    }
  }
}

/**
 * Client-side PostgreSQL (PGlite) schema sandbox & topological seed SQL generator.
 *
 * Lazy-loads Canopy's vendored PGlite 0.5.14 (`/code/vendor/pglite/0.5.14/index.js`)
 * on demand so the initial page load stays fast. Pure seed/query helpers have no
 * DOM or network dependencies and are directly testable in Node/Vitest.
 */

import { generatePostgresDdl, quotePgIdent } from "./generators.ts";
import { topologicalSortTables, type ColumnDef, type EnumDef, type SchemaGraph, type TableDef } from "./schemaModel.ts";

/** Keep aligned with `tools/sql-compiler/script.ts` and `public/code/vendor/pglite/`. */
export const PGLITE_VERSION = "0.5.14";
export const PGLITE_VENDOR_URL = `/code/vendor/pglite/${PGLITE_VERSION}`;

export interface PgliteInstance {
  query(
    sql: string,
    params?: unknown[],
    options?: { rowMode?: "array"; parsers?: Record<number, (text: string) => unknown> },
  ): Promise<{ rows: unknown[][]; fields: { name: string }[]; affectedRows?: number }>;
  close?: () => Promise<void>;
}

export interface SqlStatementPiece {
  readonly sql: string;
  readonly line: number;
  readonly start: number;
  readonly end: number;
}

export interface SandboxError {
  readonly line: number;
  readonly message: string;
}

export interface SandboxBootResult {
  readonly ok: boolean;
  readonly version: string;
  readonly summary: string;
  readonly tablesCreated: number;
  readonly statementsRun: number;
  readonly durationMs: number;
  readonly ddl: string;
  readonly error?: SandboxError;
}

export interface SandboxSeedResult {
  readonly ok: boolean;
  readonly statementsRun: number;
  readonly rowsInserted: number;
  readonly durationMs: number;
  readonly sql: string;
  readonly error?: SandboxError;
}

export interface SandboxQueryResult {
  readonly ok: boolean;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly (string | null)[])[];
  readonly rowCount: number;
  readonly affectedRows: number;
  readonly durationMs: number;
  readonly error?: SandboxError;
}

/**
 * Splits a PostgreSQL script into individual top-level statements with 1-based line numbers
 * and exact `[start, end)` character offsets for editor gutter run actions.
 */
export function splitSqlStatements(source: string): SqlStatementPiece[] {
  const statements: SqlStatementPiece[] = [];
  let line = 1;
  let start = -1;
  let startLine = 1;

  const finish = (end: number) => {
    if (start >= 0) {
      let trimmedEnd = end;
      while (trimmedEnd > start && /\s/.test(source[trimmedEnd - 1])) trimmedEnd--;
      const sql = source.slice(start, trimmedEnd);
      if (sql.length > 0) statements.push({ sql, line: startLine, start, end: trimmedEnd });
    }
    start = -1;
  };

  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (ch === "-" && source[i + 1] === "-") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") line++;
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === "$") {
      const tagMatch = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(source.slice(i));
      if (tagMatch) {
        if (start < 0) {
          start = i;
          startLine = line;
        }
        const tag = tagMatch[0];
        i += tag.length;
        const closeIdx = source.indexOf(tag, i);
        const endIdx = closeIdx >= 0 ? closeIdx + tag.length : source.length;
        for (let k = i; k < endIdx; k++) {
          if (source[k] === "\n") line++;
        }
        i = endIdx;
        continue;
      }
    }
    if (ch === "'" || ch === '"') {
      if (start < 0) {
        start = i;
        startLine = line;
      }
      const quote = ch;
      i++;
      while (i < source.length) {
        if (source[i] === "\n") line++;
        if (source[i] === quote) {
          if (source[i + 1] === quote) {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === ";") {
      finish(i);
      i++;
      continue;
    }
    if (!/\s/.test(ch) && start < 0) {
      start = i;
      startLine = line;
    }
    i++;
  }
  finish(source.length);
  return statements;
}

const SAMPLE_NAMES = ["Acme Corp", "Northwind Labs", "Helios Systems", "Vertex Cloud", "Cobalt Studio"];
const SAMPLE_PEOPLE = ["Alice Chen", "Marcus Diaz", "Priya Nair", "Liam O'Connor", "Sofia Lind"];
const SAMPLE_COUNTRIES = ["US", "GB", "DE", "CA", "JP"];
const SAMPLE_PROVIDERS = ["stripe", "adyen", "braintree", "paypal", "square"];
const SAMPLE_PRODUCTS = [
  "Mechanical Keyboard",
  "USB-C Dock",
  "Studio Monitor",
  "Ergonomic Mouse",
  "Noise-Canceling Headset",
];

function deterministicUuid(tableIdx: number, rowIdx: number): string {
  const tHex = (tableIdx + 1).toString(16).padStart(4, "0");
  const rHex = (rowIdx + 1).toString(16).padStart(12, "0");
  return `00000000-${tHex}-4000-8000-${rHex}`;
}

function sqlStringLiteral(val: string): string {
  return `'${val.replace(/'/g, "''")}'`;
}

function extractVarcharLimit(colType: string): number | null {
  const m = /\((\d+)\)/.exec(colType);
  return m ? Number(m[1]) : null;
}

function sampleLiteralForColumn(
  col: ColumnDef,
  tableIndex: number,
  rowIndex: number,
  enums: readonly EnumDef[],
): string {
  const lowerType = col.type.trim().toLowerCase();
  const lowerName = col.name.trim().toLowerCase();

  const enumDef = enums.find((e) => e.name.toLowerCase() === lowerType);
  if (enumDef && enumDef.values.length > 0) {
    return sqlStringLiteral(enumDef.values[rowIndex % enumDef.values.length]);
  }

  if (lowerType === "uuid") {
    return sqlStringLiteral(deterministicUuid(tableIndex, rowIndex));
  }
  if (/^(serial|bigserial|integer|int|int4|bigint|int8|smallint)/.test(lowerType)) {
    if (col.primaryKey || lowerName === "id") return String(rowIndex + 1);
    if (
      lowerName.includes("cents") ||
      lowerName.includes("price") ||
      lowerName.includes("amount") ||
      lowerName.includes("total")
    ) {
      return String((rowIndex + 1) * 2900);
    }
    if (lowerName.includes("quantity") || lowerName.includes("qty") || lowerName.includes("count")) {
      return String(rowIndex + 1);
    }
    return String((rowIndex + 1) * 10);
  }
  if (/^(numeric|decimal|float|double|real)/.test(lowerType)) {
    return ((rowIndex + 1) * 19.95).toFixed(2);
  }
  if (/^(bool|boolean|tinyint\(1\))/.test(lowerType)) {
    return rowIndex % 2 === 0 ? "true" : "false";
  }
  if (/^(timestamptz|timestamp|datetime)/.test(lowerType)) {
    const day = String(10 + rowIndex).padStart(2, "0");
    return sqlStringLiteral(`2026-01-${day}T10:30:00Z`);
  }
  if (lowerType === "date") {
    const day = String(10 + rowIndex).padStart(2, "0");
    return sqlStringLiteral(`2026-01-${day}`);
  }
  if (/^(json|jsonb)/.test(lowerType)) {
    return sqlStringLiteral(JSON.stringify({ seeded: true, row: rowIndex + 1 }));
  }

  // String / varchar / text heuristics
  let textVal: string;
  if (lowerName.includes("email")) {
    const handle = SAMPLE_PEOPLE[rowIndex % SAMPLE_PEOPLE.length].split(" ")[0].toLowerCase();
    textVal = `${handle}${rowIndex + 1}@example.com`;
  } else if (lowerName.includes("country")) {
    textVal = SAMPLE_COUNTRIES[rowIndex % SAMPLE_COUNTRIES.length];
  } else if (lowerName.includes("slug")) {
    textVal = `${SAMPLE_NAMES[rowIndex % SAMPLE_NAMES.length].toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${rowIndex + 1}`;
  } else if (lowerName.includes("sku")) {
    textVal = `SKU-${String(1001 + rowIndex)}`;
  } else if (lowerName.includes("prefix")) {
    textVal = `sk_live_${String(tableIndex + 1)}${String(rowIndex + 1).padStart(3, "0")}`;
  } else if (lowerName.includes("token") || lowerName.includes("hash")) {
    textVal = `tok_${deterministicUuid(tableIndex, rowIndex).slice(-12)}`;
  } else if (lowerName.includes("scope")) {
    const scopes = ["projects:read", "projects:write", "billing:admin", "users:manage", "audit:view"];
    textVal = scopes[rowIndex % scopes.length];
  } else if (lowerName.includes("provider")) {
    textVal = SAMPLE_PROVIDERS[rowIndex % SAMPLE_PROVIDERS.length];
  } else if (lowerName.includes("title")) {
    textVal = SAMPLE_PRODUCTS[rowIndex % SAMPLE_PRODUCTS.length];
  } else if (lowerName.includes("full_name") || lowerName.includes("display_name")) {
    textVal = SAMPLE_PEOPLE[rowIndex % SAMPLE_PEOPLE.length];
  } else if (lowerName === "name" || lowerName.endsWith("_name")) {
    const base = SAMPLE_NAMES[rowIndex % SAMPLE_NAMES.length];
    textVal = col.unique ? `${base} ${rowIndex + 1}` : base;
  } else if (lowerName.includes("label")) {
    textVal = `Label ${rowIndex + 1}`;
  } else if (lowerName.includes("status")) {
    textVal = rowIndex === 0 ? "active" : "pending";
  } else {
    textVal = `${col.name}_${rowIndex + 1}`;
  }

  const maxLen = extractVarcharLimit(col.type);
  if (maxLen !== null && textVal.length > maxLen) {
    textVal = textVal.slice(0, maxLen);
  }
  return sqlStringLiteral(textVal);
}

/**
 * Generates deterministic, FK-valid INSERT seed statements for every table in
 * topological parent-first order.
 */
export function generateSeedSql(graph: SchemaGraph, rowsPerTable = 3): string {
  if (graph.tables.length === 0) return "-- No tables to seed.\n";

  const count = Math.max(1, Math.min(20, rowsPerTable));
  const ordered = topologicalSortTables(graph);
  const generatedValues = new Map<string, string[]>(); // key: `${tableLower}.${colLower}` -> SQL literals
  const lines: string[] = ["-- Deterministic sample rows in FK-safe topological order"];

  ordered.forEach((table, tableIdx) => {
    if (table.columns.length === 0) return;

    const colNames = table.columns.map((c) => quotePgIdent(c.name)).join(", ");
    const valueTuples: string[] = [];

    for (let r = 0; r < count; r++) {
      const rowLiterals: string[] = [];
      for (const col of table.columns) {
        let literal: string;
        if (col.references) {
          const refKey = `${col.references.table.toLowerCase()}.${col.references.column.toLowerCase()}`;
          const parentVals = generatedValues.get(refKey);
          if (parentVals && parentVals.length > 0) {
            literal = parentVals[r % parentVals.length];
          } else {
            literal = sampleLiteralForColumn(col, tableIdx, r, graph.enums);
          }
        } else {
          literal = sampleLiteralForColumn(col, tableIdx, r, graph.enums);
        }

        const selfKey = `${table.name.toLowerCase()}.${col.name.toLowerCase()}`;
        const bucket = generatedValues.get(selfKey) ?? [];
        bucket.push(literal);
        generatedValues.set(selfKey, bucket);

        rowLiterals.push(literal);
      }
      valueTuples.push(`  (${rowLiterals.join(", ")})`);
    }

    lines.push(`INSERT INTO ${quotePgIdent(table.name)} (${colNames}) VALUES`);
    lines.push(`${valueTuples.join(",\n")}`);
    lines.push("ON CONFLICT DO NOTHING;");
    lines.push("");
  });

  return lines.join("\n").trimEnd() + "\n";
}

/**
 * Generates a helpful starter SELECT/JOIN query tailored to the given SchemaGraph.
 */
export function generateDefaultSampleQuery(graph: SchemaGraph): string {
  if (graph.tables.length === 0) return "SELECT 1 AS ok;";

  const firstRel = graph.relations.find((r) => {
    const hasFrom = graph.tables.some((t) => t.name.toLowerCase() === r.fromTable.toLowerCase());
    const hasTo = graph.tables.some((t) => t.name.toLowerCase() === r.toTable.toLowerCase());
    return hasFrom && hasTo && r.fromTable.toLowerCase() !== r.toTable.toLowerCase();
  });

  if (firstRel) {
    return [
      `SELECT a.*, b.*`,
      `FROM ${quotePgIdent(firstRel.fromTable)} a`,
      `JOIN ${quotePgIdent(firstRel.toTable)} b ON b.${quotePgIdent(firstRel.toColumn)} = a.${quotePgIdent(firstRel.fromColumn)}`,
      `LIMIT 20;`,
    ].join("\n");
  }

  const firstTable: TableDef = graph.tables[0];
  return `SELECT * FROM ${quotePgIdent(firstTable.name)} LIMIT 20;`;
}

/** Keeps PostgreSQL values formatted cleanly as text like psql. */
const PG_TEXT_PARSERS = new Proxy({} as Record<number, (text: string) => unknown>, {
  get: () => (text: string) => text,
});

function formatPgCell(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function extractPgError(caught: unknown, stmt: SqlStatementPiece): SandboxError {
  const err = caught as { message?: string; position?: string; hint?: string } | null;
  const rawMsg = err?.message ?? String(caught);
  const posNum = Number(err?.position);
  let line = stmt.line;
  if (Number.isFinite(posNum) && posNum > 0) {
    const before = stmt.sql.slice(0, posNum - 1);
    line += before.match(/\n/g)?.length ?? 0;
  }
  return {
    line,
    message: err?.hint ? `${rawMsg}. Hint: ${err.hint}` : rawMsg,
  };
}

async function defaultLoadPglite(): Promise<PgliteInstance> {
  if (typeof window === "undefined") {
    throw new Error("PGlite browser sandbox can only boot in a browser environment.");
  }
  const moduleUrl = new URL(`${PGLITE_VENDOR_URL}/index.js`, window.location.origin).href;
  const mod = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ moduleUrl)) as {
    PGlite: { create(): Promise<PgliteInstance> };
  };
  return mod.PGlite.create();
}

/**
 * Interactive PostgreSQL sandbox session backed by an in-memory PGlite instance.
 */
export class SchemaSandboxSession {
  private db: PgliteInstance | null = null;
  private bootedDdl: string | null = null;
  private readonly createDb: () => Promise<PgliteInstance>;

  constructor(createDb: () => Promise<PgliteInstance> = defaultLoadPglite) {
    this.createDb = createDb;
  }

  get isBooted(): boolean {
    return this.db !== null;
  }

  isBootedFor(graph: SchemaGraph): boolean {
    return this.db !== null && this.bootedDdl === generatePostgresDdl(graph);
  }

  async close(): Promise<void> {
    if (this.db?.close) {
      try {
        await this.db.close();
      } catch {
        // Ignore close errors on already-terminated instances
      }
    }
    this.db = null;
    this.bootedDdl = null;
  }

  async bootSchema(graph: SchemaGraph): Promise<SandboxBootResult> {
    const started = performance.now();
    const ddl = generatePostgresDdl(graph);
    await this.close();

    let db: PgliteInstance;
    try {
      db = await this.createDb();
    } catch (caught) {
      return {
        ok: false,
        version: "PostgreSQL 18",
        summary: "Failed to load the local PostgreSQL runtime.",
        tablesCreated: 0,
        statementsRun: 0,
        durationMs: Math.round(performance.now() - started),
        ddl,
        error: {
          line: 1,
          message: caught instanceof Error ? caught.message : String(caught),
        },
      };
    }

    const statements = splitSqlStatements(ddl);
    let ran = 0;

    for (const stmt of statements) {
      try {
        await db.query(stmt.sql, [], { rowMode: "array", parsers: PG_TEXT_PARSERS });
        ran++;
      } catch (caught) {
        if (db.close) await db.close().catch(() => undefined);
        const error = extractPgError(caught, stmt);
        return {
          ok: false,
          version: "PostgreSQL 18",
          summary: `DDL error at line ${error.line}: ${error.message}`,
          tablesCreated: 0,
          statementsRun: ran,
          durationMs: Math.round(performance.now() - started),
          ddl,
          error,
        };
      }
    }

    let versionLabel = "PostgreSQL 18";
    try {
      const verRes = await db.query("SELECT version()", [], { rowMode: "array", parsers: PG_TEXT_PARSERS });
      const rawVer = String(verRes.rows[0]?.[0] ?? "");
      const m = /PostgreSQL\s+(\d+(?:\.\d+)?)/i.exec(rawVer);
      if (m) versionLabel = `PostgreSQL ${m[1]}`;
    } catch {
      // Keep default label
    }

    this.db = db;
    this.bootedDdl = ddl;
    const durationMs = Math.round(performance.now() - started);
    const tablesCreated = graph.tables.length;
    return {
      ok: true,
      version: versionLabel,
      summary: `Schema compiled cleanly in ${versionLabel} (${tablesCreated} ${tablesCreated === 1 ? "table" : "tables"} created in ${durationMs} ms).`,
      tablesCreated,
      statementsRun: ran,
      durationMs,
      ddl,
    };
  }

  async seedSampleData(graph: SchemaGraph, rowsPerTable = 3): Promise<SandboxSeedResult> {
    const started = performance.now();
    const sql = generateSeedSql(graph, rowsPerTable);
    if (!this.db) {
      return {
        ok: false,
        statementsRun: 0,
        rowsInserted: 0,
        durationMs: 0,
        sql,
        error: { line: 1, message: "Boot the schema in PostgreSQL before seeding sample rows." },
      };
    }

    // Reset existing rows first so repeated Seed Sample Rows clicks are 100% idempotent.
    if (graph.tables.length > 0) {
      const tableList = topologicalSortTables(graph)
        .map((t) => quotePgIdent(t.name))
        .join(", ");
      try {
        await this.db.query(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE;`, [], {
          rowMode: "array",
          parsers: PG_TEXT_PARSERS,
        });
      } catch (caught) {
        return {
          ok: false,
          statementsRun: 0,
          rowsInserted: 0,
          durationMs: Math.round(performance.now() - started),
          sql,
          error: extractPgError(caught, {
            sql: `TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`,
            line: 1,
            start: 0,
            end: 0,
          }),
        };
      }
    }

    const statements = splitSqlStatements(sql);
    let ran = 0;
    let rowsInserted = 0;
    for (const stmt of statements) {
      try {
        const res = await this.db.query(stmt.sql, [], { rowMode: "array", parsers: PG_TEXT_PARSERS });
        ran++;
        rowsInserted += res.affectedRows ?? rowsPerTable;
      } catch (caught) {
        return {
          ok: false,
          statementsRun: ran,
          rowsInserted,
          durationMs: Math.round(performance.now() - started),
          sql,
          error: extractPgError(caught, stmt),
        };
      }
    }

    return {
      ok: true,
      statementsRun: ran,
      rowsInserted,
      durationMs: Math.round(performance.now() - started),
      sql,
    };
  }

  async runQuery(sql: string): Promise<SandboxQueryResult> {
    const started = performance.now();
    if (!this.db) {
      return {
        ok: false,
        columns: [],
        rows: [],
        rowCount: 0,
        affectedRows: 0,
        durationMs: 0,
        error: { line: 1, message: "Boot the schema in PostgreSQL first, then run your query." },
      };
    }

    const statements = splitSqlStatements(sql);
    if (statements.length === 0) {
      return {
        ok: true,
        columns: [],
        rows: [],
        rowCount: 0,
        affectedRows: 0,
        durationMs: 0,
      };
    }

    let lastColumns: string[] = [];
    let lastRows: (string | null)[][] = [];
    let totalAffected = 0;

    for (const stmt of statements) {
      try {
        const res = await this.db.query(stmt.sql, [], { rowMode: "array", parsers: PG_TEXT_PARSERS });
        if (res.fields.length > 0) {
          lastColumns = res.fields.map((f) => f.name);
          lastRows = res.rows.map((row) => row.map(formatPgCell));
        } else if (res.affectedRows) {
          totalAffected += res.affectedRows;
        }
      } catch (caught) {
        return {
          ok: false,
          columns: [],
          rows: [],
          rowCount: 0,
          affectedRows: totalAffected,
          durationMs: Math.round(performance.now() - started),
          error: extractPgError(caught, stmt),
        };
      }
    }

    return {
      ok: true,
      columns: lastColumns,
      rows: lastRows,
      rowCount: lastRows.length,
      affectedRows: totalAffected,
      durationMs: Math.round(performance.now() - started),
    };
  }
}

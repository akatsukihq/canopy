/**
 * Pure SQLite table materializer and SQL query runner for Log Viewer & SQL Explorer.
 * Operates on any `@sqlite.org/sqlite-wasm` compatible `SqliteApi` instance so the exact
 * same code runs inside `sql.worker.ts` (browser) and directly in Vitest (Node).
 */

import { quoteIdent, splitStatements } from "@/lib/browser-sql/statements.ts";
import { formatCell } from "./analytics.ts";
import {
  LOG_EXPLORER_LIMITS,
  type ParsedFileDataset,
  type QueryOutcome,
  type QueryResultSet,
  type SqlCell,
  type SqlTableInfo,
  type WorkerTablePayload,
} from "./types.ts";

export interface SqliteDb {
  readonly pointer: unknown;
  exec(options: {
    sql: string;
    bind?: unknown[];
    rowMode?: "array";
    columnNames?: string[];
    callback?: (row: unknown[]) => void;
  }): unknown;
  changes(total?: boolean): number;
  close(): void;
}

export interface SqliteApi {
  readonly oo1: {
    readonly DB: new (filename?: string, flags?: string) => SqliteDb;
  };
  readonly capi: {
    sqlite3_error_offset?: (db: unknown) => number;
    sqlite3_errmsg?: (db: unknown) => string;
  };
}

const ERROR_PREFIX = /^SQLITE_\w+: sqlite3 result code \d+: /;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Extracts a compact, worker-transferable payload from a ParsedFileDataset. */
export function buildWorkerTablePayload(dataset: ParsedFileDataset): WorkerTablePayload {
  const isTabular = dataset.format === "csv" || dataset.format === "tsv";
  const rows: (string | number | null)[][] = [];

  for (const row of dataset.rows) {
    const coreValues: Record<string, string | number | null> = {
      timestamp: row.timestamp,
      level: row.level,
      service: row.service,
      status: row.status,
      latency_ms: row.latency_ms,
      message: row.message,
      stack: row.stack,
      _file: row.fileName,
      _raw: row.raw,
    };

    // Build case-insensitive field lookup for sanitized column mapping
    const lowerFields = new Map<string, string | number | boolean | null>();
    for (const [k, v] of Object.entries(row.fields)) {
      const sanitizedKey = k
        .trim()
        .replace(/[^A-Za-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "");
      const normKey = /^[0-9]/.test(sanitizedKey) ? `c_${sanitizedKey}` : sanitizedKey || "col";
      lowerFields.set(k.toLowerCase(), v);
      lowerFields.set(normKey.toLowerCase(), v);
    }

    const tuple: (string | number | null)[] = [];
    for (const col of dataset.columns) {
      let rawVal: string | number | boolean | null | undefined;
      if (col.name === "_file") {
        rawVal = row.fileName;
      } else if (col.name === "_raw") {
        rawVal = row.raw;
      } else if (!isTabular && Object.hasOwn(coreValues, col.name)) {
        rawVal = coreValues[col.name];
      } else if (Object.hasOwn(row.fields, col.name)) {
        rawVal = row.fields[col.name];
      } else {
        rawVal = lowerFields.get(col.name.toLowerCase()) ?? null;
      }

      if (rawVal === undefined || rawVal === null) {
        tuple.push(null);
      } else if (typeof rawVal === "boolean") {
        tuple.push(col.sqlType === "TEXT" ? String(rawVal) : rawVal ? 1 : 0);
      } else if (typeof rawVal === "number") {
        tuple.push(Number.isFinite(rawVal) ? rawVal : null);
      } else {
        if (col.sqlType === "INTEGER" || col.sqlType === "REAL") {
          const parsed = Number(rawVal);
          tuple.push(Number.isFinite(parsed) ? parsed : null);
        } else {
          tuple.push(String(rawVal));
        }
      }
    }
    rows.push(tuple);
  }

  return {
    fileName: dataset.fileName,
    tableName: dataset.tableName,
    columns: dataset.columns,
    rows,
  };
}

/** Builds a CREATE TABLE statement with proper INTEGER/REAL/TEXT affinities. */
export function buildCreateTableSql(table: Pick<WorkerTablePayload, "tableName" | "columns">): string {
  const colDefs = table.columns.map((c) => `${quoteIdent(c.name)} ${c.sqlType}`).join(", ");
  return `CREATE TABLE ${quoteIdent(table.tableName)} (${colDefs});`;
}

/** Materializes all provided tables into a fresh in-memory SQLite database. */
export function loadTablesIntoDb(db: SqliteDb, tables: readonly WorkerTablePayload[]): SqlTableInfo[] {
  const loaded: SqlTableInfo[] = [];

  db.exec({ sql: "PRAGMA synchronous = OFF;" });
  db.exec({ sql: "PRAGMA journal_mode = MEMORY;" });

  for (const table of tables) {
    const createSql = buildCreateTableSql(table);
    db.exec({ sql: createSql });

    if (table.rows.length > 0 && table.columns.length > 0) {
      const colNames = table.columns.map((c) => quoteIdent(c.name)).join(", ");
      const placeholders = table.columns.map(() => "?").join(", ");
      const insertSql = `INSERT INTO ${quoteIdent(table.tableName)} (${colNames}) VALUES (${placeholders});`;

      db.exec({ sql: "BEGIN TRANSACTION;" });
      try {
        for (const row of table.rows) {
          db.exec({ sql: insertSql, bind: row as unknown[] });
        }
        db.exec({ sql: "COMMIT;" });
      } catch (err) {
        db.exec({ sql: "ROLLBACK;" });
        throw err;
      }
    }

    // Add helpful indexes on common log columns for snappy analytical queries
    const colSet = new Set(table.columns.map((c) => c.name));
    if (colSet.has("level")) {
      db.exec({
        sql: `CREATE INDEX IF NOT EXISTS ${quoteIdent(`idx_${table.tableName}_level`)} ON ${quoteIdent(table.tableName)} ("level");`,
      });
    }
    if (colSet.has("timestamp")) {
      db.exec({
        sql: `CREATE INDEX IF NOT EXISTS ${quoteIdent(`idx_${table.tableName}_ts`)} ON ${quoteIdent(table.tableName)} ("timestamp");`,
      });
    }

    loaded.push({
      tableName: table.tableName,
      fileName: table.fileName,
      rowCount: table.rows.length,
      columns: table.columns,
    });
  }

  return loaded;
}

function errorLine(sqlite3: SqliteApi, db: SqliteDb, sql: string, startLine: number): number {
  const offset = sqlite3.capi.sqlite3_error_offset?.(db.pointer) ?? -1;
  if (offset < 0) return startLine;
  const before = decoder.decode(encoder.encode(sql).slice(0, offset));
  return startLine + (before.match(/\n/g)?.length ?? 0);
}

/** Executes one or more SQL statements against the active SQLite database. */
export function executeSqlQuery(sqlite3: SqliteApi, db: SqliteDb, source: string): QueryOutcome {
  const started = performance.now();
  const statements = splitStatements(source);
  const sets: QueryResultSet[] = [];
  let setsOmitted = 0;
  let writes = 0;
  let ran = 0;
  let error: QueryOutcome["error"];

  for (const [index, statement] of statements.entries()) {
    const columns: string[] = [];
    const rows: SqlCell[][] = [];
    let totalRows = 0;
    const changedBefore = db.changes(true);

    try {
      db.exec({
        sql: statement.sql,
        rowMode: "array",
        columnNames: columns,
        callback: (row) => {
          totalRows++;
          if (rows.length < LOG_EXPLORER_LIMITS.maxQueryDisplayRows) {
            rows.push(row.map(formatCell));
          }
        },
      });
    } catch (caught) {
      error = {
        line: errorLine(sqlite3, db, statement.sql, statement.line),
        statement: index + 1,
        message: (caught instanceof Error ? caught.message : String(caught)).replace(ERROR_PREFIX, ""),
      };
      break;
    }

    ran++;
    if (columns.length > 0) {
      if (sets.length < LOG_EXPLORER_LIMITS.maxResultSets) {
        sets.push({
          line: statement.line,
          sql: statement.sql,
          columns: [...columns],
          rows,
          totalRows,
          truncated: totalRows > rows.length,
        });
      } else {
        setsOmitted++;
      }
    } else {
      const diff = db.changes(true) - changedBefore;
      if (diff > 0) writes += diff;
    }
  }

  return {
    statements: ran,
    durationMs: Math.round((performance.now() - started) * 10) / 10,
    sets,
    setsOmitted,
    writes,
    error,
  };
}

/**
 * Dedicated SQLite Explorer worker. Keeps the opened database in memory so
 * browsing tables, sorting, filtering, paginating, and running SQL queries
 * stay responsive without blocking the UI thread.
 */
import { SQLITE_VENDOR_URL } from "@/lib/browser-sql/vendor.ts";
import { quoteIdent, splitStatements } from "@/lib/browser-sql/statements.ts";
import {
  EXPLORER_LIMITS,
  SAMPLE_DATABASE_NAME,
  SAMPLE_DATABASE_SQL,
  diagnoseSqliteBytes,
  formatCell,
  prepareBytesForDeserialize,
  type BrowseRequest,
  type BrowseResult,
  type ColumnInfo,
  type DatabaseSchema,
  type DbObjectInfo,
  type ExportResult,
  type ForeignKeyInfo,
  type QueryOutcome,
  type QueryResultSet,
  type SqlCell,
  type WorkerRequest,
  type WorkerResponse,
} from "./types.ts";

type SqliteDb = {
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
};

type SqliteApi = {
  readonly oo1: {
    readonly DB: new (filename?: string, flags?: string) => SqliteDb;
  };
  readonly capi: {
    readonly SQLITE_DESERIALIZE_FREEONCLOSE?: number;
    readonly SQLITE_DESERIALIZE_RESIZEABLE?: number;
    sqlite3_deserialize(
      db: unknown,
      schema: string,
      dataPtr: number,
      dbSize: number,
      bufferSize: number,
      flags: number,
    ): number;
    sqlite3_error_offset?: (db: unknown) => number;
    sqlite3_errmsg?: (db: unknown) => string;
    sqlite3_js_db_export?: (db: SqliteDb) => Uint8Array;
  };
  readonly wasm: {
    allocFromTypedArray(bytes: Uint8Array): number;
    dealloc(ptr: number): void;
  };
};

type WorkerScope = {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse): void;
  location: Location;
};

const scope = globalThis as unknown as WorkerScope;

const ERROR_PREFIX = /^SQLITE_\w+: sqlite3 result code \d+: /;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const loadSqlite = (): Promise<SqliteApi> =>
  (
    import(
      /* webpackIgnore: true */ /* turbopackIgnore: true */ new URL(
        `${SQLITE_VENDOR_URL}/index.mjs`,
        scope.location.origin,
      ).href
    ) as Promise<{ default: () => Promise<SqliteApi> }>
  ).then((module) => module.default());

const sqliteReady = loadSqlite();
sqliteReady.catch(() => undefined);

let activeDb: SqliteDb | null = null;
let activeMeta: { label: string; sizeBytes: number; isSample: boolean } = {
  label: "",
  sizeBytes: 0,
  isSample: false,
};

function closeActiveDb(): void {
  if (activeDb) {
    try {
      activeDb.close();
    } catch {
      // Ignore double-close errors.
    }
    activeDb = null;
  }
}

function readForeignKeys(db: SqliteDb, tableName: string): ForeignKeyInfo[] {
  const fks: ForeignKeyInfo[] = [];
  try {
    db.exec({
      sql: `PRAGMA foreign_key_list(${quoteIdent(tableName)})`,
      rowMode: "array",
      callback: (row) => {
        const targetTable = String(row[2] ?? "");
        const fromCol = String(row[3] ?? "");
        if (!targetTable || !fromCol) return;
        fks.push({
          id: Number(row[0] ?? 0),
          seq: Number(row[1] ?? 0),
          table: targetTable,
          from: fromCol,
          to: row[4] === null || row[4] === undefined ? "" : String(row[4]),
          onUpdate: String(row[5] ?? ""),
          onDelete: String(row[6] ?? ""),
        });
      },
    });
  } catch {
    return [];
  }
  return fks;
}

function readPragmaInt(db: SqliteDb, pragma: string): number {
  let value = 0;
  try {
    db.exec({
      sql: `PRAGMA ${pragma}`,
      rowMode: "array",
      callback: (row) => {
        const num = Number(row[0]);
        if (Number.isFinite(num)) value = num;
      },
    });
  } catch {
    return 0;
  }
  return value;
}

function readTableColumns(db: SqliteDb, objectName: string): ColumnInfo[] {
  const columns: ColumnInfo[] = [];
  try {
    db.exec({
      sql: `PRAGMA table_info(${quoteIdent(objectName)})`,
      rowMode: "array",
      callback: (row) => {
        columns.push({
          cid: Number(row[0] ?? 0),
          name: String(row[1] ?? ""),
          type: String(row[2] ?? ""),
          notnull: Number(row[3] ?? 0) !== 0,
          defaultValue: row[4] === null || row[4] === undefined ? null : String(row[4]),
          pk: Number(row[5] ?? 0),
        });
      },
    });
  } catch {
    return [];
  }
  return columns;
}

function readRowCount(db: SqliteDb, objectName: string): number | null {
  let count: number | null = null;
  try {
    db.exec({
      sql: `SELECT COUNT(*) FROM ${quoteIdent(objectName)}`,
      rowMode: "array",
      callback: (row) => {
        const num = Number(row[0]);
        if (Number.isFinite(num)) count = num;
      },
    });
  } catch {
    return null;
  }
  return count;
}

function inspectSchema(db: SqliteDb): DatabaseSchema {
  const rawObjects: { type: string; name: string; tblName: string; sql: string | null }[] = [];
  db.exec({
    sql: `SELECT type, name, tbl_name, sql
          FROM sqlite_master
          WHERE type IN ('table', 'view', 'index')
            AND name NOT LIKE 'sqlite_%'
          ORDER BY name COLLATE NOCASE`,
    rowMode: "array",
    callback: (row) => {
      rawObjects.push({
        type: String(row[0] ?? ""),
        name: String(row[1] ?? ""),
        tblName: String(row[2] ?? ""),
        sql: row[3] === null || row[3] === undefined ? null : String(row[3]),
      });
    },
  });

  const tables: DbObjectInfo[] = [];
  const views: DbObjectInfo[] = [];
  const indexes: DbObjectInfo[] = [];

  for (const item of rawObjects) {
    if (item.type === "table") {
      tables.push({
        name: item.name,
        kind: "table",
        tableName: item.tblName,
        rowCount: readRowCount(db, item.name),
        sql: item.sql,
        columns: readTableColumns(db, item.name),
        foreignKeys: readForeignKeys(db, item.name),
      });
    } else if (item.type === "view") {
      views.push({
        name: item.name,
        kind: "view",
        tableName: item.tblName,
        rowCount: readRowCount(db, item.name),
        sql: item.sql,
        columns: readTableColumns(db, item.name),
        foreignKeys: [],
      });
    } else if (item.type === "index") {
      indexes.push({
        name: item.name,
        kind: "index",
        tableName: item.tblName,
        rowCount: null,
        sql: item.sql,
        columns: [],
        foreignKeys: [],
      });
    }
  }

  const pageSize = readPragmaInt(db, "page_size");
  const pageCount = readPragmaInt(db, "page_count");
  const computedSize = activeMeta.sizeBytes > 0 ? activeMeta.sizeBytes : pageSize * pageCount;

  return {
    label: activeMeta.label,
    sizeBytes: computedSize,
    isSample: activeMeta.isSample,
    pageSize,
    pageCount,
    tables,
    views,
    indexes,
  };
}

function buildFilterClause(
  db: SqliteDb,
  objectName: string,
  filter: string,
): { whereSql: string; bind: string[]; validColumns: Set<string> } {
  const columns = readTableColumns(db, objectName);
  const validColumns = new Set(columns.map((c) => c.name));
  const trimmed = filter.trim();
  if (!trimmed || columns.length === 0) {
    return { whereSql: "", bind: [], validColumns };
  }
  const escaped = trimmed.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
  const pattern = `%${escaped}%`;
  const predicates = columns.map((col) => `CAST(${quoteIdent(col.name)} AS TEXT) LIKE ? ESCAPE '\\'`);
  const bind = columns.map(() => pattern);
  return { whereSql: ` WHERE (${predicates.join(" OR ")})`, bind, validColumns };
}

function handleBrowse(db: SqliteDb, params: BrowseRequest): BrowseResult {
  const started = performance.now();
  const ident = quoteIdent(params.objectName);
  const { whereSql, bind, validColumns } = buildFilterClause(db, params.objectName, params.filter);

  const totalRows = readRowCount(db, params.objectName) ?? 0;
  let filteredRows = totalRows;
  if (whereSql) {
    filteredRows = 0;
    db.exec({
      sql: `SELECT COUNT(*) FROM ${ident}${whereSql}`,
      bind,
      rowMode: "array",
      callback: (row) => {
        const num = Number(row[0]);
        if (Number.isFinite(num)) filteredRows = num;
      },
    });
  }

  const orderSql =
    params.sortColumn && validColumns.has(params.sortColumn)
      ? ` ORDER BY ${quoteIdent(params.sortColumn)} ${params.sortDirection === "desc" ? "DESC" : "ASC"}`
      : "";

  const pageSize = Math.max(1, Math.min(params.pageSize, 500));
  const maxPage = Math.max(1, Math.ceil(filteredRows / pageSize));
  const page = Math.max(1, Math.min(params.page, maxPage));
  const offset = (page - 1) * pageSize;

  const columns: string[] = [];
  const rows: SqlCell[][] = [];
  db.exec({
    sql: `SELECT * FROM ${ident}${whereSql}${orderSql} LIMIT ? OFFSET ?`,
    bind: [...bind, pageSize, offset],
    rowMode: "array",
    columnNames: columns,
    callback: (row) => {
      rows.push(row.map(formatCell));
    },
  });

  // When a table has 0 matching rows, sqlite exec may not populate columnNames; fall back to schema info.
  if (columns.length === 0) {
    for (const col of readTableColumns(db, params.objectName)) {
      columns.push(col.name);
    }
  }

  return {
    objectName: params.objectName,
    columns,
    rows,
    totalRows,
    filteredRows,
    page,
    pageSize,
    durationMs: Math.round((performance.now() - started) * 10) / 10,
  };
}

function handleExport(db: SqliteDb, params: Omit<BrowseRequest, "page" | "pageSize">): ExportResult {
  const ident = quoteIdent(params.objectName);
  const { whereSql, bind, validColumns } = buildFilterClause(db, params.objectName, params.filter);
  const orderSql =
    params.sortColumn && validColumns.has(params.sortColumn)
      ? ` ORDER BY ${quoteIdent(params.sortColumn)} ${params.sortDirection === "desc" ? "DESC" : "ASC"}`
      : "";

  const limit = EXPLORER_LIMITS.maxQueryExportRows;
  const columns: string[] = [];
  const rows: SqlCell[][] = [];
  let totalRows = 0;

  db.exec({
    sql: `SELECT * FROM ${ident}${whereSql}${orderSql} LIMIT ?`,
    bind: [...bind, limit + 1],
    rowMode: "array",
    columnNames: columns,
    callback: (row) => {
      totalRows++;
      if (rows.length < limit) rows.push(row.map(formatCell));
    },
  });

  if (columns.length === 0) {
    for (const col of readTableColumns(db, params.objectName)) {
      columns.push(col.name);
    }
  }

  return {
    columns,
    rows,
    totalRows: Math.min(totalRows, limit),
    truncated: totalRows > limit,
  };
}

function errorLine(sqlite3: SqliteApi, db: SqliteDb, sql: string, startLine: number): number {
  const offset = sqlite3.capi.sqlite3_error_offset?.(db.pointer) ?? -1;
  if (offset < 0) return startLine;
  const before = decoder.decode(encoder.encode(sql).slice(0, offset));
  return startLine + (before.match(/\n/g)?.length ?? 0);
}

const SCHEMA_MUTATION_RE = /^\s*(?:CREATE|DROP|ALTER|INSERT|UPDATE|DELETE|REPLACE|VACUUM|ATTACH|DETACH)\b/i;

function handleRunQuery(sqlite3: SqliteApi, db: SqliteDb, source: string): QueryOutcome {
  const started = performance.now();
  const statements = splitStatements(source);
  const sets: QueryResultSet[] = [];
  let setsOmitted = 0;
  let writes = 0;
  let ran = 0;
  let schemaChanged = false;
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
          if (rows.length < EXPLORER_LIMITS.maxQueryDisplayRows) {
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
    if (SCHEMA_MUTATION_RE.test(statement.sql)) {
      schemaChanged = true;
    }
    if (columns.length > 0) {
      if (sets.length < EXPLORER_LIMITS.maxResultSets) {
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
      if (diff > 0) {
        writes += diff;
        schemaChanged = true;
      }
    }
  }

  const schema = schemaChanged ? inspectSchema(db) : undefined;
  return {
    statements: ran,
    durationMs: Math.round((performance.now() - started) * 10) / 10,
    sets,
    setsOmitted,
    writes,
    schemaChanged,
    schema,
    error,
  };
}

scope.onmessage = async (event) => {
  const req = event.data;
  const fail = (code: string, message: string) => {
    scope.postMessage({ id: req.id, ok: false, code, message });
  };

  if (req.type === "close") {
    closeActiveDb();
    scope.postMessage({ id: req.id, ok: true, type: "close" });
    return;
  }

  let sqlite3: SqliteApi;
  try {
    sqlite3 = await sqliteReady;
  } catch {
    fail("engine-load", "The database engine could not be loaded. Refresh and try again.");
    return;
  }

  try {
    if (req.type === "open-sample") {
      closeActiveDb();
      const db = new sqlite3.oo1.DB(":memory:", "c");
      try {
        for (const stmt of splitStatements(SAMPLE_DATABASE_SQL)) {
          db.exec({ sql: stmt.sql });
        }
        activeDb = db;
        const exportedSize = sqlite3.capi.sqlite3_js_db_export?.(db)?.byteLength ?? 0;
        activeMeta = { label: SAMPLE_DATABASE_NAME, sizeBytes: exportedSize, isSample: true };
        scope.postMessage({ id: req.id, ok: true, type: "open", schema: inspectSchema(db) });
      } catch (err) {
        db.close();
        throw err;
      }
      return;
    }

    if (req.type === "open-bytes") {
      const diagnostic = diagnoseSqliteBytes(req.bytes, req.label);
      if (diagnostic) {
        fail(diagnostic.code, diagnostic.message);
        return;
      }
      closeActiveDb();
      const normalized = prepareBytesForDeserialize(req.bytes);
      const db = new sqlite3.oo1.DB(":memory:", "c");
      const ptr = sqlite3.wasm.allocFromTypedArray(normalized);
      const flags =
        (sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE ?? 1) | (sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE ?? 2);
      const rc = sqlite3.capi.sqlite3_deserialize(
        db.pointer,
        "main",
        ptr,
        normalized.byteLength,
        normalized.byteLength,
        flags,
      );
      if (rc !== 0) {
        // With SQLITE_DESERIALIZE_FREEONCLOSE set, SQLite automatically frees `ptr` on failure.
        const detail = sqlite3.capi.sqlite3_errmsg?.(db.pointer)?.trim();
        db.close();
        fail(
          "deserialize-failed",
          detail
            ? `Could not open this SQLite database file (${detail}).`
            : "Could not open this SQLite database file. It may be corrupted or encrypted.",
        );
        return;
      }
      try {
        activeDb = db;
        activeMeta = { label: req.label, sizeBytes: req.bytes.byteLength, isSample: false };
        const schema = inspectSchema(db);
        scope.postMessage({ id: req.id, ok: true, type: "open", schema });
      } catch (err) {
        closeActiveDb();
        throw err;
      }
      return;
    }

    if (!activeDb) {
      fail("no-database", "Open a SQLite file or load the sample database first.");
      return;
    }

    if (req.type === "browse-table") {
      scope.postMessage({ id: req.id, ok: true, type: "browse", data: handleBrowse(activeDb, req.params) });
      return;
    }

    if (req.type === "export-table") {
      scope.postMessage({ id: req.id, ok: true, type: "export", data: handleExport(activeDb, req.params) });
      return;
    }

    if (req.type === "run-query") {
      scope.postMessage({
        id: req.id,
        ok: true,
        type: "query",
        outcome: handleRunQuery(sqlite3, activeDb, req.sql),
      });
    }
  } catch (caught) {
    const rawMessage = caught instanceof Error ? caught.message : String(caught);
    fail("sqlite-error", rawMessage.replace(ERROR_PREFIX, ""));
  }
};

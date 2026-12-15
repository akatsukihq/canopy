/**
 * Shared types and constants for Log Viewer & SQL Explorer.
 * Pure module: touches no DOM, Worker, or network APIs.
 */

export const SQLITE_VERSION = "3.54.1-build1";
export const SQLITE_VENDOR_URL = `/code/vendor/sqlite/${SQLITE_VERSION}`;

export const LOG_PAGE_SIZE_OPTIONS = [50, 100, 250] as const;

export const LOG_EXPLORER_LIMITS = {
  defaultPageSize: 50,
  maxQueryDisplayRows: 5_000,
  maxFileBytes: 52_428_800, // 50 MiB per file
  maxFiles: 12,
  maxResultSets: 12,
  queryTimeoutMs: 15_000,
  syncTimeoutMs: 45_000,
  defaultHistogramBuckets: 28,
} as const;

export const LOG_LEVELS = ["ERROR", "WARN", "INFO", "DEBUG"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type LogFormat = "jsonl" | "json" | "nginx" | "syslog" | "kv" | "csv" | "tsv" | "plain";

export type FieldScalar = string | number | boolean | null;

export interface NormalizedLogRow {
  readonly id: string;
  readonly fileId: string;
  readonly fileName: string;
  readonly tableName: string;
  readonly lineNumber: number;
  readonly timestamp: string | null;
  readonly timestampMs: number | null;
  readonly level: LogLevel;
  readonly service: string | null;
  readonly status: number | null;
  readonly latency_ms: number | null;
  readonly message: string;
  readonly stack: string | null;
  readonly fields: Readonly<Record<string, FieldScalar>>;
  readonly raw: string;
}

export type SqlColumnType = "INTEGER" | "REAL" | "TEXT";

export interface ColumnSchema {
  readonly name: string;
  readonly sqlType: SqlColumnType;
  readonly nullable: boolean;
}

export interface ParsedFileDataset {
  readonly id: string;
  readonly fileName: string;
  readonly tableName: string;
  readonly format: LogFormat;
  readonly sizeBytes: number;
  readonly rowCount: number;
  readonly errorCount: number;
  readonly warnCount: number;
  readonly columns: readonly ColumnSchema[];
  readonly rows: readonly NormalizedLogRow[];
  readonly warnings: readonly string[];
}

export interface TimeWindowFilter {
  readonly startMs: number;
  readonly endMs: number;
  readonly label: string;
}

export interface LogFilterState {
  readonly levels: readonly LogLevel[];
  readonly fileId: string; // "all" or specific fileId
  readonly search: string;
  readonly useRegex: boolean;
  readonly timeWindow: TimeWindowFilter | null;
  readonly fingerprint: string | null;
}

export interface HistogramBucket {
  readonly index: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly label: string;
  readonly total: number;
  readonly error: number;
  readonly warn: number;
  readonly info: number;
  readonly debug: number;
}

export interface ErrorGroup {
  readonly id: string;
  readonly fingerprint: string;
  readonly level: "ERROR" | "WARN";
  readonly count: number;
  readonly sharePct: number;
  readonly services: readonly string[];
  readonly files: readonly string[];
  readonly firstSeen: string | null;
  readonly lastSeen: string | null;
  readonly firstSeenMs: number | null;
  readonly lastSeenMs: number | null;
  readonly sampleRow: NormalizedLogRow;
}

export type SqlCell = string | null;

export interface SqlStatement {
  readonly sql: string;
  readonly line: number;
  readonly start: number;
  readonly end: number;
}

export interface SqlTableInfo {
  readonly tableName: string;
  readonly fileName: string;
  readonly rowCount: number;
  readonly columns: readonly ColumnSchema[];
}

export interface QueryResultSet {
  readonly line: number;
  readonly sql: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly SqlCell[])[];
  readonly totalRows: number;
  readonly truncated: boolean;
}

export interface QueryOutcome {
  readonly statements: number;
  readonly durationMs: number;
  readonly sets: readonly QueryResultSet[];
  readonly setsOmitted: number;
  readonly writes: number;
  readonly error?: {
    readonly line: number;
    readonly statement: number;
    readonly message: string;
  };
}

export interface SqlPresetQuery {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly sql: string;
}

export interface StarterDatasetFile {
  readonly name: string;
  readonly content: string;
}

export interface StarterDatasetSpec {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly files: readonly StarterDatasetFile[];
  readonly defaultSql: string;
  readonly presetQueries: readonly SqlPresetQuery[];
}

/** Compact table payload transferred to the SQL Web Worker. */
export interface WorkerTablePayload {
  readonly fileName: string;
  readonly tableName: string;
  readonly columns: readonly ColumnSchema[];
  readonly rows: readonly (readonly (string | number | null)[])[];
}

export type SqlWorkerRequest =
  | { readonly id: number; readonly type: "sync-tables"; readonly tables: readonly WorkerTablePayload[] }
  | { readonly id: number; readonly type: "run-query"; readonly sql: string }
  | { readonly id: number; readonly type: "close" };

export type SqlWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly type: "synced"; readonly tables: readonly SqlTableInfo[] }
  | { readonly id: number; readonly ok: true; readonly type: "query"; readonly outcome: QueryOutcome }
  | { readonly id: number; readonly ok: true; readonly type: "close" }
  | { readonly id: number; readonly ok: false; readonly code: string; readonly message: string };

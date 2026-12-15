/**
 * Streaming-friendly, pure TypeScript multi-format log & tabular file parsers.
 * Supports JSONL / NDJSON, JSON arrays, Nginx / Apache access & error logs,
 * Syslog (RFC 3164 & 5424), Key=Value (logfmt), CSV / TSV, and structured plain logs.
 */

import type {
  ColumnSchema,
  FieldScalar,
  LogFormat,
  LogLevel,
  NormalizedLogRow,
  ParsedFileDataset,
  SqlColumnType,
} from "./types.ts";

const SQLITE_RESERVED = new Set([
  "abort",
  "action",
  "add",
  "after",
  "all",
  "alter",
  "analyze",
  "and",
  "as",
  "asc",
  "attach",
  "autoincrement",
  "before",
  "begin",
  "between",
  "by",
  "cascade",
  "case",
  "cast",
  "check",
  "collate",
  "column",
  "commit",
  "conflict",
  "constraint",
  "create",
  "cross",
  "current_date",
  "current_time",
  "current_timestamp",
  "database",
  "default",
  "deferrable",
  "deferred",
  "delete",
  "desc",
  "detach",
  "distinct",
  "drop",
  "each",
  "else",
  "end",
  "escape",
  "except",
  "exclusive",
  "exists",
  "explain",
  "fail",
  "for",
  "foreign",
  "from",
  "full",
  "glob",
  "group",
  "having",
  "if",
  "ignore",
  "immediate",
  "in",
  "index",
  "indexed",
  "initially",
  "inner",
  "insert",
  "instead",
  "intersect",
  "into",
  "is",
  "isnull",
  "join",
  "key",
  "left",
  "like",
  "limit",
  "match",
  "natural",
  "no",
  "not",
  "notnull",
  "null",
  "of",
  "offset",
  "on",
  "or",
  "order",
  "outer",
  "plan",
  "pragma",
  "primary",
  "query",
  "raise",
  "recursive",
  "references",
  "regexp",
  "reindex",
  "release",
  "rename",
  "replace",
  "restrict",
  "right",
  "rollback",
  "row",
  "select",
  "set",
  "table",
  "temp",
  "temporary",
  "then",
  "to",
  "transaction",
  "trigger",
  "union",
  "unique",
  "update",
  "using",
  "vacuum",
  "values",
  "view",
  "virtual",
  "when",
  "where",
  "with",
  "without",
]);

/** Converts an arbitrary filename into a clean, unquoted-friendly SQLite table name. */
export function sanitizeTableName(fileName: string, existing?: ReadonlySet<string>): string {
  const baseName = fileName.replace(/^.*[\\/]/, "");
  const withoutExt = baseName.replace(/\.(jsonl|ndjson|json|log|txt|csv|tsv|gz)$/i, "");
  let clean = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!clean) clean = "logs";
  if (/^[0-9]/.test(clean) || SQLITE_RESERVED.has(clean)) {
    clean = `t_${clean}`;
  }
  if (!existing || !existing.has(clean)) return clean;
  let suffix = 2;
  while (existing.has(`${clean}_${suffix}`)) suffix++;
  return `${clean}_${suffix}`;
}

/** Sanitizes a column name so SQL queries stay ergonomic while preventing collisions. */
export function sanitizeColumnName(raw: string, used: Set<string>): string {
  let clean = raw
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!clean) clean = "col";
  if (/^[0-9]/.test(clean)) clean = `c_${clean}`;
  const lower = clean.toLowerCase();
  if (!used.has(lower)) {
    used.add(lower);
    return clean;
  }
  let suffix = 2;
  while (used.has(`${lower}_${suffix}`)) suffix++;
  const unique = `${clean}_${suffix}`;
  used.add(unique.toLowerCase());
  return unique;
}

const NGINX_ACCESS_RE =
  /^(\S+)\s+(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+"([A-Z]+)\s+([^"\s]+)(?:\s+([^"]+))?"\s+(\d{3})\s+(\d+|-)(?:\s+"([^"]*)"\s+"([^"]*)")?(.*)$/;

const NGINX_ERROR_RE = /^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2})\s+\[([a-z]+)\]\s+(\d+#\d+):\s+(?:\*(\d+)\s+)?(.*)$/i;

const SYSLOG_5424_RE = /^<(\d+)>(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(?:\[[^\]]*\]|-)\s*(.*)$/;

const SYSLOG_3164_RE =
  /^([A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})\s+(\S+)\s+([A-Za-z0-9._-]+)(?:\[(\d+)\])?:\s*(.*)$/;

const PLAIN_TIMESTAMPED_RE =
  /^(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+(?:\[?(FATAL|CRITICAL|CRIT|ERR|ERROR|WARN|WARNING|INFO|DEBUG|TRACE)\]?)\s+(?:\[([^\]]+)\]\s+)?(.*)$/i;

const MONTHS: Readonly<Record<string, number>> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

/** Parses ISO-8601, epoch seconds/ms, Nginx CLF dates, Nginx error dates, and Syslog dates. */
export function parseTimestamp(value: unknown): { iso: string; ms: number } | null {
  if (value === null || value === undefined || value === "") return null;

  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value > 1e9 ? value * 1000 : NaN;
    if (Number.isFinite(ms)) {
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) return { iso: d.toISOString(), ms: d.getTime() };
    }
    return null;
  }

  const raw = String(value).trim();
  if (!raw) return null;

  // Numeric string timestamp
  if (/^\d{10,13}(?:\.\d+)?$/.test(raw)) {
    const num = Number(raw);
    const ms = num > 1e12 ? num : num * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return { iso: d.toISOString(), ms: d.getTime() };
  }

  // Nginx CLF: 15/Dec/2026:10:05:12 +0000
  const clf = /^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?:\s+([+-]\d{4}))?$/.exec(raw);
  if (clf) {
    const month = MONTHS[clf[2].toLowerCase()];
    if (month !== undefined) {
      const tz = clf[7] ? `${clf[7].slice(0, 3)}:${clf[7].slice(3)}` : "Z";
      const isoStr = `${clf[3]}-${String(month + 1).padStart(2, "0")}-${clf[1]}T${clf[4]}:${clf[5]}:${clf[6]}${tz}`;
      const ms = Date.parse(isoStr);
      if (Number.isFinite(ms)) return { iso: new Date(ms).toISOString(), ms };
    }
  }

  // Nginx error log: 2026/12/15 10:05:12
  const nginxErr = /^(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}:\d{2}:\d{2})$/.exec(raw);
  if (nginxErr) {
    const isoStr = `${nginxErr[1]}-${nginxErr[2]}-${nginxErr[3]}T${nginxErr[4]}Z`;
    const ms = Date.parse(isoStr);
    if (Number.isFinite(ms)) return { iso: new Date(ms).toISOString(), ms };
  }

  // Syslog RFC 3164: Dec 15 10:05:12
  const syslog = /^([A-Za-z]{3})\s+(\d{1,2})\s+(\d{2}:\d{2}:\d{2})$/.exec(raw);
  if (syslog) {
    const month = MONTHS[syslog[1].toLowerCase()];
    if (month !== undefined) {
      const year = new Date().getUTCFullYear();
      const isoStr = `${year}-${String(month + 1).padStart(2, "0")}-${syslog[2].padStart(2, "0")}T${syslog[3]}Z`;
      const ms = Date.parse(isoStr);
      if (Number.isFinite(ms)) return { iso: new Date(ms).toISOString(), ms };
    }
  }

  // Space-separated ISO date: 2026-12-15 10:05:12.123
  const spaceIso = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2}(?:\.\d+)?)(?:\s*(Z|[+-]\d{2}:?\d{2}))?$/.exec(raw);
  if (spaceIso) {
    const isoStr = `${spaceIso[1]}T${spaceIso[2]}${spaceIso[3] ?? "Z"}`;
    const ms = Date.parse(isoStr);
    if (Number.isFinite(ms)) return { iso: new Date(ms).toISOString(), ms };
  }

  // Standard ISO or RFC date
  if (/\d{4}-\d{2}-\d{2}/.test(raw)) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return { iso: new Date(ms).toISOString(), ms };
  }

  return null;
}

export function normalizeLevel(raw: unknown, status?: number | null): LogLevel {
  if (raw !== null && raw !== undefined && String(raw).trim() !== "") {
    const upper = String(raw).trim().toUpperCase();
    if (
      upper === "ERROR" ||
      upper === "ERR" ||
      upper === "FATAL" ||
      upper === "CRITICAL" ||
      upper === "CRIT" ||
      upper === "ALERT" ||
      upper === "EMERG" ||
      upper === "PANIC" ||
      upper === "SEVERE" ||
      upper === "50" ||
      upper === "60"
    ) {
      return "ERROR";
    }
    if (upper === "WARN" || upper === "WARNING" || upper === "WRN" || upper === "40") {
      return "WARN";
    }
    if (
      upper === "DEBUG" ||
      upper === "DBG" ||
      upper === "TRACE" ||
      upper === "VERBOSE" ||
      upper === "10" ||
      upper === "20"
    ) {
      return "DEBUG";
    }
    if (upper === "INFO" || upper === "INF" || upper === "NOTICE" || upper === "30") {
      return "INFO";
    }
  }
  if (typeof status === "number" && Number.isFinite(status)) {
    if (status >= 500) return "ERROR";
    if (status >= 400) return "WARN";
  }
  return "INFO";
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const cleaned = value.trim().replace(/ms$/i, "");
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function toScalar(value: unknown): FieldScalar {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return typeof value === "number" && !Number.isFinite(value) ? null : value;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function getKeyCaseInsensitive(obj: Record<string, unknown>, candidates: readonly string[]): unknown {
  for (const key of candidates) {
    if (Object.hasOwn(obj, key) && obj[key] !== undefined && obj[key] !== null && obj[key] !== "") {
      return obj[key];
    }
  }
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const key of candidates) {
    const v = lowerMap.get(key.toLowerCase());
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

const TIMESTAMP_KEYS = [
  "timestamp",
  "ts",
  "time",
  "@timestamp",
  "datetime",
  "created_at",
  "order_date",
  "logged_at",
  "date",
];
const LEVEL_KEYS = ["level", "severity", "lvl", "log_level", "log.level", "priority"];
const SERVICE_KEYS = ["service", "app", "logger", "component", "source", "module", "upstream", "channel", "segment"];
const STATUS_KEYS = ["status", "status_code", "http_status", "response_status", "code"];
const LATENCY_KEYS = [
  "latency_ms",
  "duration_ms",
  "response_time_ms",
  "elapsed_ms",
  "shipping_ms",
  "latency",
  "duration",
];
const MESSAGE_KEYS = ["message", "msg", "error", "err", "reason", "event", "summary", "description"];
const STACK_KEYS = ["stack", "stack_trace", "stacktrace", "traceback", "exception"];

/** Parses a key=value / logfmt line into a key-value map. */
export function parseKeyValuePairs(line: string): Record<string, string> {
  const result: Record<string, string> = {};
  let i = 0;
  const len = line.length;

  while (i < len) {
    while (i < len && /\s/.test(line[i])) i++;
    if (i >= len) break;

    const keyStart = i;
    while (i < len && line[i] !== "=" && !/\s/.test(line[i])) i++;
    if (i >= len || line[i] !== "=") {
      // Skip non-kv token
      while (i < len && !/\s/.test(line[i])) i++;
      continue;
    }
    const key = line.slice(keyStart, i).trim();
    i++; // consume '='
    if (!key) continue;

    let value = "";
    if (i < len && (line[i] === '"' || line[i] === "'")) {
      const quote = line[i];
      i++;
      while (i < len) {
        if (line[i] === "\\" && i + 1 < len) {
          const next = line[i + 1];
          value += next === "n" ? "\n" : next === "t" ? "\t" : next;
          i += 2;
          continue;
        }
        if (line[i] === quote) {
          i++;
          break;
        }
        value += line[i];
        i++;
      }
    } else {
      const valStart = i;
      while (i < len && !/\s/.test(line[i])) i++;
      value = line.slice(valStart, i);
    }
    result[key] = value;
  }

  return result;
}

/** RFC 4180 streaming-style CSV/TSV parser supporting quoted fields & embedded newlines. */
export function parseDelimitedRecords(content: string, delimiter: "," | "\t"): string[][] {
  const stripped = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const len = stripped.length;

  while (i < len) {
    const ch = stripped[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && stripped[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        field += ch;
        i++;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") {
        records.push(row);
      }
      row = [];
      if (ch === "\r" && i + 1 < len && stripped[i + 1] === "\n") i += 2;
      else i++;
      continue;
    }
    field += ch;
    i++;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== "") {
      records.push(row);
    }
  }

  return records;
}

function coercePrimitive(raw: string): FieldScalar {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "null" || trimmed === "NULL") return null;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  // Preserve leading-zero numeric strings like zip codes or IDs ("00123") as text
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed) && trimmed.length <= 15) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return trimmed;
}

/** Auto-detects format from filename extension and leading non-empty lines. */
export function detectLogFormat(content: string, fileName = ""): LogFormat {
  const lower = fileName.toLowerCase();
  const stripped = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  const trimmed = stripped.trimStart();

  if (!trimmed) {
    if (lower.endsWith(".csv")) return "csv";
    if (lower.endsWith(".tsv")) return "tsv";
    if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson")) return "jsonl";
    if (lower.endsWith(".json")) return "json";
    return "plain";
  }

  // Gather first 6 non-empty lines
  const sampleLines: string[] = [];
  for (const line of stripped.split(/\r?\n/)) {
    const t = line.trim();
    if (t) {
      sampleLines.push(t);
      if (sampleLines.length >= 6) break;
    }
  }

  if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson")) return "jsonl";
  if (lower.endsWith(".tsv")) return "tsv";
  if (lower.endsWith(".csv")) return "csv";

  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return "json";
    } catch {
      // Fall through
    }
  }

  // Check if sample lines are JSON objects (JSONL)
  let jsonLineHits = 0;
  for (const line of sampleLines) {
    if (line.startsWith("{") && line.endsWith("}")) {
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          jsonLineHits++;
        }
      } catch {
        // Not valid JSON
      }
    }
  }
  if (jsonLineHits > 0 && jsonLineHits >= Math.ceil(sampleLines.length * 0.5)) {
    return "jsonl";
  }

  // Single JSON object or array
  if (lower.endsWith(".json")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return "json";
      if (parsed && typeof parsed === "object") return "jsonl";
    } catch {
      // Fall through
    }
  }

  // Nginx / Apache access or error log
  if (sampleLines.some((line) => NGINX_ACCESS_RE.test(line) || NGINX_ERROR_RE.test(line))) {
    return "nginx";
  }

  // Syslog
  if (sampleLines.some((line) => SYSLOG_5424_RE.test(line) || SYSLOG_3164_RE.test(line))) {
    return "syslog";
  }

  // Key=value (logfmt): at least 3 k=v pairs on the first line
  const kvPairs = Object.keys(parseKeyValuePairs(sampleLines[0] ?? ""));
  if (kvPairs.length >= 3) {
    return "kv";
  }

  // Delimited heuristic if no extension matched
  if (sampleLines.length >= 2) {
    const firstTabs = (sampleLines[0].match(/\t/g) ?? []).length;
    const secondTabs = (sampleLines[1].match(/\t/g) ?? []).length;
    if (firstTabs >= 2 && firstTabs === secondTabs) return "tsv";

    const firstCommas = (sampleLines[0].match(/,/g) ?? []).length;
    const secondCommas = (sampleLines[1].match(/,/g) ?? []).length;
    if (firstCommas >= 2 && firstCommas === secondCommas && !PLAIN_TIMESTAMPED_RE.test(sampleLines[0])) {
      return "csv";
    }
  }

  return "plain";
}

function buildRowFromObject(
  obj: Record<string, unknown>,
  meta: { fileId: string; fileName: string; tableName: string; lineNumber: number; raw: string },
): NormalizedLogRow {
  const fields: Record<string, FieldScalar> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      // Flatten one level for nested objects like { http: { status: 500 } } while also storing JSON string
      const nested = v as Record<string, unknown>;
      fields[k] = toScalar(v);
      for (const [nk, nv] of Object.entries(nested)) {
        const flatKey = `${k}_${nk}`;
        if (!Object.hasOwn(fields, flatKey)) {
          fields[flatKey] = toScalar(nv);
        }
      }
    } else {
      fields[k] = toScalar(v);
    }
  }

  const rawTs = getKeyCaseInsensitive(obj, TIMESTAMP_KEYS);
  const parsedTs = parseTimestamp(rawTs);

  const rawStatus = getKeyCaseInsensitive(obj, STATUS_KEYS);
  const statusNum = toFiniteNumber(rawStatus);
  const status =
    statusNum !== null && Number.isInteger(statusNum) && statusNum >= 100 && statusNum <= 599 ? statusNum : null;

  const rawLatency = getKeyCaseInsensitive(obj, LATENCY_KEYS);
  let latencyMs = toFiniteNumber(rawLatency);
  if (latencyMs === null) {
    const reqTime = getKeyCaseInsensitive(obj, ["request_time", "rt", "upstream_response_time"]);
    const sec = toFiniteNumber(reqTime);
    if (sec !== null) latencyMs = Math.round(sec * 1000 * 10) / 10;
  }

  const rawLevel = getKeyCaseInsensitive(obj, LEVEL_KEYS);
  const level = normalizeLevel(rawLevel, status);

  const rawService = getKeyCaseInsensitive(obj, SERVICE_KEYS);
  const service = rawService !== undefined ? String(rawService) : null;

  const rawStack = getKeyCaseInsensitive(obj, STACK_KEYS);
  const stack = rawStack !== undefined ? String(rawStack) : null;

  const rawMessage = getKeyCaseInsensitive(obj, MESSAGE_KEYS);
  let message = rawMessage !== undefined ? String(rawMessage) : "";
  if (!message) {
    const method = getKeyCaseInsensitive(obj, ["method", "http_method"]);
    const path = getKeyCaseInsensitive(obj, ["path", "url", "uri", "endpoint"]);
    if (method && path) {
      message = `${String(method)} ${String(path)}${status !== null ? ` → ${status}` : ""}`;
    } else {
      // Synthesize readable summary from first few scalar fields
      const preview = Object.entries(fields)
        .filter(([, val]) => val !== null && val !== "")
        .slice(0, 4)
        .map(([k, val]) => `${k}=${String(val)}`)
        .join(" · ");
      message = preview || meta.raw.slice(0, 140);
    }
  }

  return {
    id: `${meta.fileId}:${meta.lineNumber}`,
    fileId: meta.fileId,
    fileName: meta.fileName,
    tableName: meta.tableName,
    lineNumber: meta.lineNumber,
    timestamp: parsedTs?.iso ?? null,
    timestampMs: parsedTs?.ms ?? null,
    level,
    service,
    status,
    latency_ms: latencyMs,
    message,
    stack,
    fields,
    raw: meta.raw,
  };
}

function inferColumnType(values: readonly FieldScalar[]): SqlColumnType {
  let seenNonNull = false;
  let allInt = true;
  let allNum = true;

  for (const val of values) {
    if (val === null || val === undefined || val === "") continue;
    seenNonNull = true;
    if (typeof val === "number") {
      if (!Number.isInteger(val)) allInt = false;
    } else if (typeof val === "boolean") {
      allInt = true;
    } else {
      allInt = false;
      allNum = false;
      break;
    }
  }

  if (!seenNonNull) return "TEXT";
  if (allInt) return "INTEGER";
  if (allNum) return "REAL";
  return "TEXT";
}

function buildColumnsForRows(
  rows: readonly NormalizedLogRow[],
  format: LogFormat,
  explicitColumnOrder?: readonly string[],
): ColumnSchema[] {
  const isTabular = format === "csv" || format === "tsv";
  const used = new Set<string>(["_file", "_raw"]);
  const colValues = new Map<string, FieldScalar[]>();
  const colNulls = new Map<string, boolean>();
  const orderedNames: string[] = [];

  const registerCol = (name: string) => {
    if (!colValues.has(name)) {
      colValues.set(name, []);
      colNulls.set(name, false);
      orderedNames.push(name);
    }
  };

  if (isTabular && explicitColumnOrder && explicitColumnOrder.length > 0) {
    for (const col of explicitColumnOrder) {
      const safe = sanitizeColumnName(col, used);
      registerCol(safe);
    }
    for (const row of rows) {
      const entries = Object.entries(row.fields);
      for (let i = 0; i < orderedNames.length; i++) {
        const colName = orderedNames[i];
        const origKey = explicitColumnOrder[i];
        const val = origKey !== undefined ? (row.fields[origKey] ?? null) : (entries[i]?.[1] ?? null);
        colValues.get(colName)!.push(val);
        if (val === null) colNulls.set(colName, true);
      }
    }
  } else {
    // Standard normalized columns first for log formats
    const coreColumns: readonly string[] = [
      "timestamp",
      "level",
      "service",
      "status",
      "latency_ms",
      "message",
      "stack",
    ];
    const keyMap = new Map<string, string>(); // raw field key -> sanitized sql col name

    for (const core of coreColumns) {
      used.add(core);
      registerCol(core);
      keyMap.set(core, core);
    }

    // Collect all extra top-level keys from rows
    for (const row of rows) {
      for (const k of Object.keys(row.fields)) {
        const lower = k.toLowerCase();
        if (
          lower === "_file" ||
          lower === "_raw" ||
          lower === "timestamp" ||
          lower === "level" ||
          lower === "service" ||
          lower === "status" ||
          lower === "latency_ms" ||
          lower === "message" ||
          lower === "stack"
        ) {
          continue;
        }
        if (!keyMap.has(k)) {
          const safe = sanitizeColumnName(k, used);
          keyMap.set(k, safe);
          registerCol(safe);
        }
      }
    }

    for (const row of rows) {
      const coreValues: Record<string, FieldScalar> = {
        timestamp: row.timestamp,
        level: row.level,
        service: row.service,
        status: row.status,
        latency_ms: row.latency_ms,
        message: row.message,
        stack: row.stack,
      };
      for (const colName of orderedNames) {
        let val: FieldScalar = null;
        if (Object.hasOwn(coreValues, colName)) {
          val = coreValues[colName];
        } else {
          // Find original key matching colName
          for (const [rawKey, mapped] of keyMap.entries()) {
            if (mapped === colName) {
              val = row.fields[rawKey] ?? null;
              break;
            }
          }
        }
        colValues.get(colName)!.push(val);
        if (val === null) colNulls.set(colName, true);
      }
    }
  }

  const schemas: ColumnSchema[] = orderedNames.map((name) => {
    const vals = colValues.get(name) ?? [];
    let sqlType = inferColumnType(vals);
    if (name === "status") sqlType = "INTEGER";
    if (name === "latency_ms") sqlType = "REAL";
    if (name === "timestamp" || name === "level" || name === "service" || name === "message" || name === "stack") {
      sqlType = "TEXT";
    }
    return {
      name,
      sqlType,
      nullable: colNulls.get(name) ?? true,
    };
  });

  // Always expose _file and _raw metadata columns for cross-file queries
  schemas.push({ name: "_file", sqlType: "TEXT", nullable: false });
  schemas.push({ name: "_raw", sqlType: "TEXT", nullable: false });

  return schemas;
}

/** Parses a single file's text into a structured ParsedFileDataset ready for both Log Explorer & SQLite. */
export function parseLogFile(options: {
  id: string;
  fileName: string;
  content: string;
  sizeBytes?: number;
  existingTableNames?: ReadonlySet<string>;
  forcedFormat?: LogFormat;
}): ParsedFileDataset {
  const { id, fileName, content, existingTableNames, forcedFormat } = options;
  const sizeBytes = options.sizeBytes ?? new TextEncoder().encode(content).byteLength;
  const tableName = sanitizeTableName(fileName, existingTableNames);
  const format = forcedFormat ?? detectLogFormat(content, fileName);
  const warnings: string[] = [];
  const rows: NormalizedLogRow[] = [];
  let explicitHeaders: string[] | undefined;

  const stripped = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;

  if (format === "json") {
    try {
      const parsed = JSON.parse(stripped);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      list.forEach((item, idx) => {
        const obj =
          item && typeof item === "object" && !Array.isArray(item)
            ? (item as Record<string, unknown>)
            : { value: item };
        rows.push(
          buildRowFromObject(obj, {
            fileId: id,
            fileName,
            tableName,
            lineNumber: idx + 1,
            raw: JSON.stringify(item),
          }),
        );
      });
    } catch (err) {
      warnings.push(`JSON parse warning: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else if (format === "jsonl") {
    const lines = stripped.split(/\r?\n/);
    let malformed = 0;
    for (let idx = 0; idx < lines.length; idx++) {
      const raw = lines[idx];
      const trimmed = raw.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        const obj =
          parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : { value: parsed };
        rows.push(
          buildRowFromObject(obj, {
            fileId: id,
            fileName,
            tableName,
            lineNumber: idx + 1,
            raw: trimmed,
          }),
        );
      } catch {
        malformed++;
        rows.push({
          id: `${id}:${idx + 1}`,
          fileId: id,
          fileName,
          tableName,
          lineNumber: idx + 1,
          timestamp: null,
          timestampMs: null,
          level: "WARN",
          service: null,
          status: null,
          latency_ms: null,
          message: trimmed,
          stack: null,
          fields: { message: trimmed, _parse_error: "invalid_json" },
          raw: trimmed,
        });
      }
    }
    if (malformed > 0) {
      warnings.push(
        `${malformed} ${malformed === 1 ? "line was" : "lines were"} not valid JSON and kept as plain text.`,
      );
    }
  } else if (format === "csv" || format === "tsv") {
    const delimiter = format === "tsv" ? "\t" : ",";
    const records = parseDelimitedRecords(stripped, delimiter);
    if (records.length > 0) {
      const headerRow = records[0].map((h, i) => h.trim() || `column_${i + 1}`);
      explicitHeaders = headerRow;
      for (let r = 1; r < records.length; r++) {
        const rec = records[r];
        const obj: Record<string, unknown> = {};
        for (let c = 0; c < headerRow.length; c++) {
          obj[headerRow[c]] = coercePrimitive(rec[c] ?? "");
        }
        rows.push(
          buildRowFromObject(obj, {
            fileId: id,
            fileName,
            tableName,
            lineNumber: r + 1,
            raw: rec.join(delimiter),
          }),
        );
      }
    }
  } else if (format === "nginx") {
    const lines = stripped.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      const trimmed = lines[idx].trim();
      if (!trimmed) continue;

      const accessMatch = NGINX_ACCESS_RE.exec(trimmed);
      if (accessMatch) {
        const [, ip, , user, dateStr, method, reqPath, protocol, statusStr, bytesStr, referer, userAgent, tail] =
          accessMatch;
        const parsedTs = parseTimestamp(dateStr);
        const status = Number(statusStr);
        const bytes = bytesStr === "-" ? null : Number(bytesStr);
        const extraKv = tail ? parseKeyValuePairs(tail) : {};

        let latencyMs: number | null = null;
        if (extraKv.latency_ms) latencyMs = toFiniteNumber(extraKv.latency_ms);
        else if (extraKv.rt) {
          const sec = toFiniteNumber(extraKv.rt);
          latencyMs = sec !== null ? Math.round(sec * 1000 * 10) / 10 : null;
        } else if (extraKv.request_time) {
          const sec = toFiniteNumber(extraKv.request_time);
          latencyMs = sec !== null ? Math.round(sec * 1000 * 10) / 10 : null;
        } else if (tail) {
          const trailingMs = /(\d+(?:\.\d+)?)\s*ms\b/i.exec(tail);
          if (trailingMs) latencyMs = Number(trailingMs[1]);
        }

        const level = normalizeLevel(null, status);
        const fields: Record<string, FieldScalar> = {
          ip,
          user: user === "-" ? null : user,
          method,
          path: reqPath,
          protocol: protocol || "HTTP/1.1",
          status,
          bytes: Number.isFinite(bytes ?? NaN) ? bytes : null,
          referer: referer && referer !== "-" ? referer : null,
          user_agent: userAgent || null,
          latency_ms: latencyMs,
        };
        for (const [k, v] of Object.entries(extraKv)) {
          if (!Object.hasOwn(fields, k)) fields[k] = coercePrimitive(v);
        }

        rows.push({
          id: `${id}:${idx + 1}`,
          fileId: id,
          fileName,
          tableName,
          lineNumber: idx + 1,
          timestamp: parsedTs?.iso ?? null,
          timestampMs: parsedTs?.ms ?? null,
          level,
          service: extraKv.upstream || extraKv.service || "nginx",
          status,
          latency_ms: latencyMs,
          message: `${method} ${reqPath} → ${status}${latencyMs !== null ? ` (${latencyMs}ms)` : ""}`,
          stack: null,
          fields,
          raw: trimmed,
        });
        continue;
      }

      const errorMatch = NGINX_ERROR_RE.exec(trimmed);
      if (errorMatch) {
        const [, dateStr, lvl, pidTid, connId, rest] = errorMatch;
        const parsedTs = parseTimestamp(dateStr);
        const level = normalizeLevel(lvl);
        const clientMatch = /client:\s*([^,]+)/i.exec(rest);
        const upstreamMatch = /upstream:\s*"([^"]+)"/i.exec(rest);
        const requestMatch = /request:\s*"([^"]+)"/i.exec(rest);
        const mainMsg = rest.split(", client:")[0]?.trim() || rest;

        rows.push({
          id: `${id}:${idx + 1}`,
          fileId: id,
          fileName,
          tableName,
          lineNumber: idx + 1,
          timestamp: parsedTs?.iso ?? null,
          timestampMs: parsedTs?.ms ?? null,
          level,
          service: "nginx-error",
          status: level === "ERROR" ? 502 : null,
          latency_ms: null,
          message: mainMsg,
          stack: rest !== mainMsg ? rest : null,
          fields: {
            pid_tid: pidTid,
            connection_id: connId ? Number(connId) : null,
            ip: clientMatch ? clientMatch[1].trim() : null,
            upstream: upstreamMatch ? upstreamMatch[1].trim() : null,
            request: requestMatch ? requestMatch[1].trim() : null,
          },
          raw: trimmed,
        });
        continue;
      }

      // Unrecognized line in nginx file
      rows.push({
        id: `${id}:${idx + 1}`,
        fileId: id,
        fileName,
        tableName,
        lineNumber: idx + 1,
        timestamp: null,
        timestampMs: null,
        level: /error|crit|emerg|alert/i.test(trimmed) ? "ERROR" : /warn/i.test(trimmed) ? "WARN" : "INFO",
        service: "nginx",
        status: null,
        latency_ms: null,
        message: trimmed,
        stack: null,
        fields: {},
        raw: trimmed,
      });
    }
  } else if (format === "syslog") {
    const lines = stripped.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      const trimmed = lines[idx].trim();
      if (!trimmed) continue;

      const m5424 = SYSLOG_5424_RE.exec(trimmed);
      if (m5424) {
        const [, priStr, , tsStr, host, app, pid, msgId, msg] = m5424;
        const pri = Number(priStr);
        const severity = pri % 8;
        const level: LogLevel = severity <= 3 ? "ERROR" : severity === 4 ? "WARN" : severity >= 7 ? "DEBUG" : "INFO";
        const parsedTs = parseTimestamp(tsStr);
        rows.push({
          id: `${id}:${idx + 1}`,
          fileId: id,
          fileName,
          tableName,
          lineNumber: idx + 1,
          timestamp: parsedTs?.iso ?? null,
          timestampMs: parsedTs?.ms ?? null,
          level,
          service: app === "-" ? host : app,
          status: null,
          latency_ms: null,
          message: msg,
          stack: null,
          fields: {
            host,
            app: app === "-" ? null : app,
            pid: pid === "-" ? null : coercePrimitive(pid),
            msg_id: msgId === "-" ? null : msgId,
            priority: pri,
          },
          raw: trimmed,
        });
        continue;
      }

      const m3164 = SYSLOG_3164_RE.exec(trimmed);
      if (m3164) {
        const [, tsStr, host, app, pid, msg] = m3164;
        const parsedTs = parseTimestamp(tsStr);
        const level: LogLevel = /\b(error|err|fatal|crit|failed|exception)\b/i.test(msg)
          ? "ERROR"
          : /\b(warn|warning|retry|timeout)\b/i.test(msg)
            ? "WARN"
            : /\bdebug\b/i.test(msg)
              ? "DEBUG"
              : "INFO";
        rows.push({
          id: `${id}:${idx + 1}`,
          fileId: id,
          fileName,
          tableName,
          lineNumber: idx + 1,
          timestamp: parsedTs?.iso ?? null,
          timestampMs: parsedTs?.ms ?? null,
          level,
          service: app,
          status: null,
          latency_ms: null,
          message: msg,
          stack: null,
          fields: { host, pid: pid ? Number(pid) : null },
          raw: trimmed,
        });
        continue;
      }

      rows.push({
        id: `${id}:${idx + 1}`,
        fileId: id,
        fileName,
        tableName,
        lineNumber: idx + 1,
        timestamp: null,
        timestampMs: null,
        level: "INFO",
        service: null,
        status: null,
        latency_ms: null,
        message: trimmed,
        stack: null,
        fields: {},
        raw: trimmed,
      });
    }
  } else if (format === "kv") {
    const lines = stripped.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      const trimmed = lines[idx].trim();
      if (!trimmed) continue;
      const kv = parseKeyValuePairs(trimmed);
      const coerced: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(kv)) {
        coerced[k] = coercePrimitive(v);
      }
      rows.push(
        buildRowFromObject(coerced, {
          fileId: id,
          fileName,
          tableName,
          lineNumber: idx + 1,
          raw: trimmed,
        }),
      );
    }
  } else {
    // Structured plain log with multi-line stack trace stitching
    const lines = stripped.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      const raw = lines[idx];
      if (!raw.trim()) continue;

      const isStackContinuation =
        rows.length > 0 &&
        (/^\s+(at\s+|File\s+"|Caused by:|\.\.\.\s+\d+\s+more)/.test(raw) ||
          /^(Caused by:|Traceback \(most recent call last\):)/.test(raw));

      if (isStackContinuation) {
        const prev = rows[rows.length - 1];
        const nextStack = prev.stack ? `${prev.stack}\n${raw}` : raw;
        rows[rows.length - 1] = {
          ...prev,
          stack: nextStack,
          raw: `${prev.raw}\n${raw}`,
        };
        continue;
      }

      const trimmed = raw.trim();
      const matched = PLAIN_TIMESTAMPED_RE.exec(trimmed);
      if (matched) {
        const [, tsStr, lvl, svc, msg] = matched;
        const parsedTs = parseTimestamp(tsStr);
        rows.push({
          id: `${id}:${idx + 1}`,
          fileId: id,
          fileName,
          tableName,
          lineNumber: idx + 1,
          timestamp: parsedTs?.iso ?? null,
          timestampMs: parsedTs?.ms ?? null,
          level: normalizeLevel(lvl),
          service: svc || null,
          status: null,
          latency_ms: null,
          message: msg,
          stack: null,
          fields: {},
          raw: trimmed,
        });
      } else {
        const level: LogLevel = /\b(ERROR|FATAL|CRITICAL|EXCEPTION)\b/i.test(trimmed)
          ? "ERROR"
          : /\b(WARN|WARNING)\b/i.test(trimmed)
            ? "WARN"
            : /\b(DEBUG|TRACE)\b/i.test(trimmed)
              ? "DEBUG"
              : "INFO";
        rows.push({
          id: `${id}:${idx + 1}`,
          fileId: id,
          fileName,
          tableName,
          lineNumber: idx + 1,
          timestamp: null,
          timestampMs: null,
          level,
          service: null,
          status: null,
          latency_ms: null,
          message: trimmed,
          stack: null,
          fields: {},
          raw: trimmed,
        });
      }
    }
  }

  const columns = buildColumnsForRows(rows, format, explicitHeaders);
  let errorCount = 0;
  let warnCount = 0;
  for (const row of rows) {
    if (row.level === "ERROR") errorCount++;
    else if (row.level === "WARN") warnCount++;
  }

  return {
    id,
    fileName,
    tableName,
    format,
    sizeBytes,
    rowCount: rows.length,
    errorCount,
    warnCount,
    columns,
    rows,
    warnings,
  };
}

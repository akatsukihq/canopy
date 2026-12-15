/**
 * Pure analytics, filtering, error-spike histogram bucketing, stack-trace fingerprint
 * clustering, SQL splitting, and CSV/JSON export helpers for Log Viewer & SQL Explorer.
 */

import type { ErrorGroup, HistogramBucket, LogFilterState, NormalizedLogRow, SqlCell, SqlStatement } from "./types.ts";

export function validateRegexPattern(
  pattern: string,
): { valid: true; regex: RegExp | null } | { valid: false; error: string } {
  const trimmed = pattern.trim();
  if (!trimmed) return { valid: true, regex: null };
  try {
    return { valid: true, regex: new RegExp(trimmed, "i") };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const short = rawMsg.replace(/^Invalid regular expression:\s*\/.*?\/[a-z]*:\s*/i, "");
    return { valid: false, error: short || "Invalid regex pattern" };
  }
}

/**
 * Strips dynamic identifiers (UUIDs, timestamps, IP addresses, request/user IDs,
 * emails, hex hashes, and numeric values) so recurring errors cluster cleanly.
 */
export function normalizeErrorFingerprint(row: Pick<NormalizedLogRow, "message" | "stack">): string {
  const normalizeText = (input: string): string =>
    input
      // ISO timestamps
      .replace(/\b\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g, "<TIMESTAMP>")
      // UUIDs
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<UUID>")
      // Emails
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "<EMAIL>")
      // IPv4 addresses (with optional port)
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, "<IP>")
      // Prefixed IDs like req_9f8a7c, usr_1042, ord_8821, cus_abc123, trace-991a
      .replace(
        /\b(?:req|usr|user|ord|order|cus|cust|pay|inv|sess|tok|trace|span|tx|ch|pi|sub)[_-][A-Za-z0-9-]{3,}\b/gi,
        "<ID>",
      )
      // Hex literals & long hex hashes (>= 8 chars)
      .replace(/\b0x[0-9a-f]+\b/gi, "<HEX>")
      .replace(/\b[0-9a-f]{8,}\b/gi, "<HEX>")
      // Numeric path segments (/users/1234/orders -> /users/<N>/orders)
      .replace(/\/(\d+)(?=\/|\b)/g, "/<N>")
      // Durations & measurements (e.g. 4210ms, 12.4s, 512KB)
      .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s|us|ns|kb|mb|gb|b)\b/gi, "<N>")
      // Standalone numbers
      .replace(/\b\d+(?:\.\d+)?\b/g, "<N>")
      .replace(/\s+/g, " ")
      .trim();

  const baseMessage = normalizeText(row.message);

  if (row.stack) {
    const stackLines = row.stack
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    // Pick first meaningful stack frame (e.g. `at processPayment (...)` or error class header)
    const frame = stackLines.find((l) => /^at\s+/.test(l)) ?? stackLines[0];
    if (frame) {
      const normalizedFrame = normalizeText(frame).replace(/:<N>:<N>\)/g, ":<N>)");
      if (normalizedFrame && !baseMessage.includes(normalizedFrame)) {
        return `${baseMessage}  @  ${normalizedFrame}`;
      }
    }
  }

  return baseMessage || "(empty message)";
}

/** Filters normalized log rows by level, file, time window, error group fingerprint, and regex/text search. */
export function filterLogRows(
  rows: readonly NormalizedLogRow[],
  filter: LogFilterState,
): { readonly rows: NormalizedLogRow[]; readonly regexError: string | null } {
  const activeLevels = new Set(filter.levels);
  const trimmedSearch = filter.search.trim();
  let regex: RegExp | null = null;
  let regexError: string | null = null;

  if (trimmedSearch && filter.useRegex) {
    const check = validateRegexPattern(trimmedSearch);
    if (check.valid) {
      regex = check.regex;
    } else {
      regexError = check.error;
    }
  }

  const lowerNeedle = trimmedSearch.toLowerCase();
  const out: NormalizedLogRow[] = [];

  for (const row of rows) {
    if (!activeLevels.has(row.level)) continue;
    if (filter.fileId !== "all" && row.fileId !== filter.fileId) continue;

    if (filter.timeWindow) {
      if (row.timestampMs === null) continue;
      if (row.timestampMs < filter.timeWindow.startMs || row.timestampMs > filter.timeWindow.endMs) {
        continue;
      }
    }

    if (filter.fingerprint !== null) {
      if (normalizeErrorFingerprint(row) !== filter.fingerprint) continue;
    }

    if (trimmedSearch) {
      if (filter.useRegex) {
        if (regex) {
          const hit =
            regex.test(row.message) ||
            (row.service !== null && regex.test(row.service)) ||
            (row.stack !== null && regex.test(row.stack)) ||
            regex.test(row.raw);
          if (!hit) continue;
        }
        // When regex is invalid, keep rows visible while showing the safe error badge.
      } else {
        const hit =
          row.message.toLowerCase().includes(lowerNeedle) ||
          (row.service !== null && row.service.toLowerCase().includes(lowerNeedle)) ||
          (row.stack !== null && row.stack.toLowerCase().includes(lowerNeedle)) ||
          row.raw.toLowerCase().includes(lowerNeedle);
        if (!hit) continue;
      }
    }

    out.push(row);
  }

  return { rows: out, regexError };
}

function formatBucketLabel(ms: number, multiDay: boolean): string {
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  if (multiDay) {
    const mon = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${mon}-${day} ${hh}:${mm}`;
  }
  return `${hh}:${mm}:${ss}`;
}

/**
 * Buckets timestamped log rows into evenly spaced time bins for the interactive
 * Error-Spike Timeline Histogram.
 */
export function buildErrorHistogram(rows: readonly NormalizedLogRow[], bucketCount = 28): HistogramBucket[] {
  let minMs = Infinity;
  let maxMs = -Infinity;
  let timestampedCount = 0;

  for (const row of rows) {
    if (row.timestampMs === null) continue;
    timestampedCount++;
    if (row.timestampMs < minMs) minMs = row.timestampMs;
    if (row.timestampMs > maxMs) maxMs = row.timestampMs;
  }

  if (timestampedCount === 0 || !Number.isFinite(minMs) || !Number.isFinite(maxMs)) {
    return [];
  }

  const count = Math.max(1, Math.min(60, Math.floor(bucketCount)));
  const spanMs = maxMs - minMs;

  if (spanMs === 0) {
    let error = 0;
    let warn = 0;
    let info = 0;
    let debug = 0;
    for (const row of rows) {
      if (row.timestampMs === null) continue;
      if (row.level === "ERROR") error++;
      else if (row.level === "WARN") warn++;
      else if (row.level === "DEBUG") debug++;
      else info++;
    }
    return [
      {
        index: 0,
        startMs: minMs,
        endMs: maxMs,
        label: formatBucketLabel(minMs, false),
        total: timestampedCount,
        error,
        warn,
        info,
        debug,
      },
    ];
  }

  const multiDay = spanMs > 24 * 60 * 60 * 1000;
  const bucketWidth = spanMs / count;
  const buckets: Array<{
    index: number;
    startMs: number;
    endMs: number;
    label: string;
    total: number;
    error: number;
    warn: number;
    info: number;
    debug: number;
  }> = [];

  for (let i = 0; i < count; i++) {
    const startMs = Math.floor(minMs + i * bucketWidth);
    const endMs = i === count - 1 ? maxMs : Math.floor(minMs + (i + 1) * bucketWidth) - 1;
    buckets.push({
      index: i,
      startMs,
      endMs: Math.max(startMs, endMs),
      label: formatBucketLabel(startMs, multiDay),
      total: 0,
      error: 0,
      warn: 0,
      info: 0,
      debug: 0,
    });
  }

  for (const row of rows) {
    if (row.timestampMs === null) continue;
    const rawIdx = Math.floor(((row.timestampMs - minMs) / spanMs) * count);
    const idx = Math.max(0, Math.min(count - 1, rawIdx));
    const bucket = buckets[idx];
    bucket.total++;
    if (row.level === "ERROR") bucket.error++;
    else if (row.level === "WARN") bucket.warn++;
    else if (row.level === "DEBUG") bucket.debug++;
    else bucket.info++;
  }

  return buckets;
}

/**
 * Groups ERROR and WARN log rows by normalized message/stack-trace fingerprint,
 * ranked by occurrence count with share percentage, services, and first/last seen.
 */
export function groupErrorRows(rows: readonly NormalizedLogRow[]): ErrorGroup[] {
  type MutableCluster = {
    fingerprint: string;
    level: "ERROR" | "WARN";
    count: number;
    services: Set<string>;
    files: Set<string>;
    firstSeen: string | null;
    lastSeen: string | null;
    firstSeenMs: number | null;
    lastSeenMs: number | null;
    sampleRow: NormalizedLogRow;
  };

  const clusters = new Map<string, MutableCluster>();
  let totalErrorsAndWarns = 0;

  for (const row of rows) {
    if (row.level !== "ERROR" && row.level !== "WARN") continue;
    totalErrorsAndWarns++;
    const fp = normalizeErrorFingerprint(row);
    const existing = clusters.get(fp);

    if (!existing) {
      const services = new Set<string>();
      if (row.service) services.add(row.service);
      clusters.set(fp, {
        fingerprint: fp,
        level: row.level,
        count: 1,
        services,
        files: new Set([row.fileName]),
        firstSeen: row.timestamp,
        lastSeen: row.timestamp,
        firstSeenMs: row.timestampMs,
        lastSeenMs: row.timestampMs,
        sampleRow: row,
      });
    } else {
      existing.count++;
      if (row.level === "ERROR") existing.level = "ERROR";
      if (row.service) existing.services.add(row.service);
      existing.files.add(row.fileName);
      if (row.stack && !existing.sampleRow.stack) {
        existing.sampleRow = row;
      }
      if (row.timestampMs !== null) {
        if (existing.firstSeenMs === null || row.timestampMs < existing.firstSeenMs) {
          existing.firstSeenMs = row.timestampMs;
          existing.firstSeen = row.timestamp;
        }
        if (existing.lastSeenMs === null || row.timestampMs > existing.lastSeenMs) {
          existing.lastSeenMs = row.timestampMs;
          existing.lastSeen = row.timestamp;
        }
      }
    }
  }

  if (totalErrorsAndWarns === 0) return [];

  const groups: ErrorGroup[] = Array.from(clusters.values()).map((c, idx) => ({
    id: `grp_${idx + 1}`,
    fingerprint: c.fingerprint,
    level: c.level,
    count: c.count,
    sharePct: Math.round((c.count / totalErrorsAndWarns) * 1000) / 10,
    services: Array.from(c.services).sort(),
    files: Array.from(c.files).sort(),
    firstSeen: c.firstSeen,
    lastSeen: c.lastSeen,
    firstSeenMs: c.firstSeenMs,
    lastSeenMs: c.lastSeenMs,
    sampleRow: c.sampleRow,
  }));

  groups.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.level !== b.level) return a.level === "ERROR" ? -1 : 1;
    return a.fingerprint.localeCompare(b.fingerprint);
  });

  return groups;
}

export function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

export function formatCell(value: unknown): SqlCell {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) {
    const hex = Array.from(value.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
    return `x'${hex}${value.length > 16 ? "…" : ""}'`;
  }
  return String(value);
}

function escapeCsvField(cell: SqlCell): string {
  if (cell === null) return "";
  return /[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

export function rowsToCsv(columns: readonly string[], rows: readonly (readonly SqlCell[])[]): string {
  const lines: string[] = [columns.map(escapeCsvField).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsvField).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function rowsToJson(columns: readonly string[], rows: readonly (readonly SqlCell[])[]): string {
  const objects = rows.map((row) => {
    const record: Record<string, SqlCell> = {};
    for (let i = 0; i < columns.length; i++) {
      const base = columns[i] || `column_${i + 1}`;
      const key = Object.hasOwn(record, base) ? `${base}_${i + 1}` : base;
      record[key] = row[i] ?? null;
    }
    return record;
  });
  return `${JSON.stringify(objects, null, 2)}\n`;
}

const isWordChar = (c: string) => /[A-Za-z0-9_$]/.test(c);

/** Splits a SQL script into individual statements with exact character offsets for gutter Run buttons. */
export function splitStatements(source: string): SqlStatement[] {
  const statements: SqlStatement[] = [];
  let line = 1;
  let start = -1;
  let startLine = 1;
  const words: string[] = [];
  let triggerBody = false;
  let caseDepth = 0;

  const finish = (end: number) => {
    if (start >= 0) {
      let trimmedEnd = end;
      while (trimmedEnd > start && /\s/.test(source[trimmedEnd - 1])) trimmedEnd--;
      const sql = source.slice(start, trimmedEnd);
      if (sql.length > 0) statements.push({ sql, line: startLine, start, end: trimmedEnd });
    }
    start = -1;
    words.length = 0;
    triggerBody = false;
    caseDepth = 0;
  };
  const begin = (index: number) => {
    if (start < 0) {
      start = index;
      startLine = line;
    }
  };
  const isTrigger = () =>
    words[0] === "CREATE" &&
    (words[1] === "TRIGGER" || ((words[1] === "TEMP" || words[1] === "TEMPORARY") && words[2] === "TRIGGER"));

  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === "\n") {
      line++;
      i++;
    } else if (c === "-" && source[i + 1] === "-") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (c === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") line++;
        i++;
      }
      i += 2;
    } else if (c === "'" || c === '"' || c === "`" || c === "[") {
      begin(i);
      const close = c === "[" ? "]" : c;
      i++;
      while (i < source.length) {
        if (source[i] === "\n") line++;
        if (source[i] === close) {
          if (close !== "]" && source[i + 1] === close) i++;
          else break;
        }
        i++;
      }
      i++;
    } else if (c === ";") {
      if (triggerBody) i++;
      else {
        finish(i);
        i++;
      }
    } else if (isWordChar(c)) {
      begin(i);
      let end = i;
      while (end < source.length && isWordChar(source[end])) end++;
      const word = source.slice(i, end).toUpperCase();
      if (words.length < 4) words.push(word);
      if (isTrigger()) {
        if (word === "BEGIN") triggerBody = true;
        else if (triggerBody && word === "CASE") caseDepth++;
        else if (triggerBody && word === "END") {
          if (caseDepth > 0) caseDepth--;
          else triggerBody = false;
        }
      }
      i = end;
    } else {
      if (!/\s/.test(c)) begin(i);
      i++;
    }
  }
  finish(source.length);
  return statements;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimestampCompact(iso: string | null): string {
  if (!iso) return "—";
  // Display YYYY-MM-DD HH:MM:SS.mmm or HH:MM:SS.mmm cleanly
  const m = /^\d{4}-(\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z?$/.exec(iso);
  if (!m) return iso;
  return `${m[1]} ${m[2]}${m[3] ? `.${m[3].padEnd(3, "0")}` : ""}`;
}

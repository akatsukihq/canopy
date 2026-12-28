import { readFileSync } from "node:fs";
import path from "node:path";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { beforeAll, describe, expect, it } from "vitest";

import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import { parseToolJsonMigration } from "../lib/tool-migrations/schema.ts";
import {
  buildErrorHistogram,
  filterLogRows,
  groupErrorRows,
  normalizeErrorFingerprint,
  rowsToCsv,
  rowsToJson,
  validateRegexPattern,
} from "../tools/log-sql-explorer/analytics.ts";
import { splitStatements } from "../lib/browser-sql/statements.ts";
import { STARTER_DATASETS } from "../tools/log-sql-explorer/datasets.ts";
import { detectLogFormat, parseLogFile, sanitizeTableName } from "../tools/log-sql-explorer/parser.ts";
import run from "../tools/log-sql-explorer/run.ts";
import { buildWorkerTablePayload, executeSqlQuery, loadTablesIntoDb } from "../tools/log-sql-explorer/sqlEngine.ts";

let sqlite3;

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});

describe("Log Viewer & SQL Explorer — Multi-Format Parsing", () => {
  it("sanitizes filenames into clean, unique SQL table names", () => {
    const used = new Set();
    const t1 = sanitizeTableName("api-errors.jsonl", used);
    used.add(t1);
    const t2 = sanitizeTableName("api-errors.csv", used);
    used.add(t2);
    const t3 = sanitizeTableName("2026-access.log", used);
    used.add(t3);
    const t4 = sanitizeTableName("select.csv", used);

    expect(t1).toBe("api_errors");
    expect(t2).toBe("api_errors_2");
    expect(t3).toBe("t_2026_access");
    expect(t4).toBe("t_select");
  });

  it("parses JSONL / NDJSON logs, normalizes fields, and safely flags malformed lines", () => {
    const content = [
      JSON.stringify({
        timestamp: "2026-12-15T10:05:42.490Z",
        level: "error",
        service: "billing-service",
        status: 504,
        latency_ms: 5012,
        user_id: "usr_108",
        message: "StripeTimeoutError: payment intent pi_9031aa timed out",
        stack: "StripeTimeoutError\n    at confirmIntent (/app/stripe.ts:142:17)",
      }),
      "{broken json line",
      JSON.stringify({
        ts: "2026-12-15T10:06:00.000Z",
        lvl: "info",
        app: "api-gateway",
        http_status: 200,
        duration_ms: 42,
        msg: "OK",
      }),
    ].join("\n");

    expect(detectLogFormat(content, "app.jsonl")).toBe("jsonl");
    const parsed = parseLogFile({ id: "f1", fileName: "app.jsonl", content });

    expect(parsed.format).toBe("jsonl");
    expect(parsed.rowCount).toBe(3);
    expect(parsed.errorCount).toBe(1);
    expect(parsed.warnCount).toBe(1); // malformed line kept as WARN
    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({
      level: "ERROR",
      service: "billing-service",
      status: 504,
      latency_ms: 5012,
    });
    expect(parsed.rows[2]).toMatchObject({
      level: "INFO",
      service: "api-gateway",
      status: 200,
      latency_ms: 42,
    });
    expect(parsed.columns.some((c) => c.name === "_file")).toBe(true);
    expect(parsed.columns.some((c) => c.name === "_raw")).toBe(true);
    expect(parsed.columns.find((c) => c.name === "status")?.sqlType).toBe("INTEGER");
    expect(parsed.columns.find((c) => c.name === "latency_ms")?.sqlType).toBe("REAL");
  });

  it("parses Nginx combined access logs and Nginx error logs with status & latency", () => {
    const access = [
      '198.51.100.14 - - [15/Dec/2026:11:00:04 +0000] "GET /api/v2/search HTTP/2.0" 200 8421 "-" "Chrome/131" rt=0.048 upstream=search-api',
      '198.51.100.91 - - [15/Dec/2026:11:04:01 +0000] "GET /api/v2/search HTTP/2.0" 504 569 "-" "Chrome/131" rt=5.002 upstream=search-api',
      '192.0.2.77 - - [15/Dec/2026:11:05:22 +0000] "GET /.env HTTP/1.1" 404 162 "-" "python-requests/2.32" rt=0.003 upstream=web-app',
    ].join("\n");

    const parsedAccess = parseLogFile({ id: "ng1", fileName: "nginx-access.log", content: access });
    expect(parsedAccess.format).toBe("nginx");
    expect(parsedAccess.rowCount).toBe(3);
    expect(parsedAccess.rows[0].level).toBe("INFO");
    expect(parsedAccess.rows[0].latency_ms).toBe(48);
    expect(parsedAccess.rows[1].level).toBe("ERROR");
    expect(parsedAccess.rows[1].status).toBe(504);
    expect(parsedAccess.rows[1].latency_ms).toBe(5002);
    expect(parsedAccess.rows[2].level).toBe("WARN");
    expect(parsedAccess.rows[2].status).toBe(404);

    const errLog =
      '2026/12/15 11:04:01 [error] 1042#0: *981 upstream timed out (110: Connection timed out), client: 198.51.100.91, server: shop.example, request: "GET /api/v2/search HTTP/2.0"';
    const parsedErr = parseLogFile({ id: "ng2", fileName: "nginx-error.log", content: errLog });
    expect(parsedErr.format).toBe("nginx");
    expect(parsedErr.rows[0].level).toBe("ERROR");
    expect(parsedErr.rows[0].fields.ip).toBe("198.51.100.91");
  });

  it("parses Syslog, Key=Value (logfmt), and plain multi-line stack traces", () => {
    const kvContent = [
      'ts=2026-12-15T12:00:00Z level=info service=worker latency_ms=15 msg="job started"',
      'ts=2026-12-15T12:00:02Z level=error service=worker status=500 latency_ms=890 msg="db write failed"',
    ].join("\n");
    const kv = parseLogFile({ id: "kv1", fileName: "worker.log", content: kvContent });
    expect(kv.format).toBe("kv");
    expect(kv.rowCount).toBe(2);
    expect(kv.errorCount).toBe(1);
    expect(kv.rows[1].message).toBe("db write failed");

    const plainStack = [
      "2026-12-15T12:01:00Z ERROR [payments] Unhandled rejection during charge",
      "    at PaymentService.charge (/app/pay.ts:44:9)",
      "    at async Checkout.run (/app/checkout.ts:12:5)",
      "2026-12-15T12:01:05Z INFO [payments] Health check passed",
    ].join("\n");
    const plain = parseLogFile({ id: "pl1", fileName: "server.txt", content: plainStack });
    expect(plain.rowCount).toBe(2);
    expect(plain.rows[0].level).toBe("ERROR");
    expect(plain.rows[0].service).toBe("payments");
    expect(plain.rows[0].stack).toContain("PaymentService.charge");
  });

  it("parses RFC 4180 CSV with quoted commas/escapes and infers INTEGER/REAL/TEXT types", () => {
    const csv = [
      "id,name,plan,mrr_usd,active",
      '1,"Northstar, Inc.",enterprise,14500.50,true',
      '2,"Atlas ""Pay""",growth,4200,false',
    ].join("\n");

    const parsed = parseLogFile({ id: "c1", fileName: "customers.csv", content: csv });
    expect(parsed.format).toBe("csv");
    expect(parsed.rowCount).toBe(2);
    expect(parsed.rows[0].fields.name).toBe("Northstar, Inc.");
    expect(parsed.rows[1].fields.name).toBe('Atlas "Pay"');
    expect(parsed.columns.find((c) => c.name === "id")?.sqlType).toBe("INTEGER");
    expect(parsed.columns.find((c) => c.name === "mrr_usd")?.sqlType).toBe("REAL");
    expect(parsed.columns.find((c) => c.name === "plan")?.sqlType).toBe("TEXT");
  });
});

describe("Log Viewer & SQL Explorer — Filtering, Histogram & Error Grouping", () => {
  it("filters by level, file, regex (with safe invalid-regex handling), and time window", () => {
    const starter = STARTER_DATASETS[0];
    const logs = parseLogFile({ id: "f_logs", fileName: starter.files[0].name, content: starter.files[0].content });
    const users = parseLogFile({ id: "f_users", fileName: starter.files[1].name, content: starter.files[1].content });
    const combined = [...logs.rows, ...users.rows];

    // Level + file filter
    const errorsOnly = filterLogRows(combined, {
      levels: ["ERROR"],
      fileId: "f_logs",
      search: "",
      useRegex: true,
      timeWindow: null,
      fingerprint: null,
    });
    expect(errorsOnly.regexError).toBeNull();
    expect(errorsOnly.rows.length).toBeGreaterThan(5);
    expect(errorsOnly.rows.every((r) => r.level === "ERROR" && r.fileId === "f_logs")).toBe(true);

    // Valid regex search
    const stripeErrors = filterLogRows(combined, {
      levels: ["ERROR", "WARN", "INFO", "DEBUG"],
      fileId: "f_logs",
      search: "StripeTimeoutError|RedisConnectionReset",
      useRegex: true,
      timeWindow: null,
      fingerprint: null,
    });
    expect(stripeErrors.regexError).toBeNull();
    expect(stripeErrors.rows.length).toBeGreaterThan(5);

    // Invalid regex returns safe error string instead of throwing
    const badCheck = validateRegexPattern("[unclosed");
    expect(badCheck.valid).toBe(false);
    const invalidRes = filterLogRows(combined, {
      levels: ["ERROR"],
      fileId: "f_logs",
      search: "[unclosed",
      useRegex: true,
      timeWindow: null,
      fingerprint: null,
    });
    expect(invalidRes.regexError).toBeTruthy();
    expect(invalidRes.rows.length).toBe(errorsOnly.rows.length);

    // Histogram bucketing + clicking a bucket to filter time window
    const buckets = buildErrorHistogram(logs.rows, 16);
    expect(buckets.length).toBe(16);
    const totalInBuckets = buckets.reduce((sum, b) => sum + b.total, 0);
    expect(totalInBuckets).toBe(logs.rowCount);
    const spikeBucket = buckets.find((b) => b.error > 0);
    expect(spikeBucket).toBeDefined();

    const windowed = filterLogRows(logs.rows, {
      levels: ["ERROR", "WARN", "INFO", "DEBUG"],
      fileId: "all",
      search: "",
      useRegex: true,
      timeWindow: { startMs: spikeBucket.startMs, endMs: spikeBucket.endMs, label: spikeBucket.label },
      fingerprint: null,
    });
    expect(windowed.rows.length).toBe(spikeBucket.total);
  });

  it("clusters recurring errors by stripping UUIDs, IPs, request IDs, and numbers", () => {
    const fp1 = normalizeErrorFingerprint({
      message:
        "RedisConnectionReset: ECONNRESET from 10.24.0.19:6379 while reading key sess:7d92f1e0-8b2a-4c11-9a02-1234567890ab",
      stack: "Error: read ECONNRESET\n    at RedisSocket.onError (/app/src/cache/redis.ts:95:11)",
    });
    const fp2 = normalizeErrorFingerprint({
      message:
        "RedisConnectionReset: ECONNRESET from 10.24.0.21:6379 while reading key sess:4a11c3d9-1e4b-4f88-b220-abcdef012345",
      stack: "Error: read ECONNRESET\n    at RedisSocket.onError (/app/src/cache/redis.ts:95:11)",
    });
    expect(fp1).toBe(fp2);
    expect(fp1).toContain("<IP>");
    expect(fp1).toContain("<UUID>");

    const incidentLogs = parseLogFile({
      id: "inc",
      fileName: STARTER_DATASETS[0].files[0].name,
      content: STARTER_DATASETS[0].files[0].content,
    });
    const groups = groupErrorRows(incidentLogs.rows);
    expect(groups.length).toBeGreaterThanOrEqual(4);
    // Top cluster should be StripeTimeoutError with multiple occurrences
    expect(groups[0].fingerprint).toContain("StripeTimeoutError");
    expect(groups[0].count).toBeGreaterThanOrEqual(7);
    expect(groups[0].sharePct).toBeGreaterThan(20);
    expect(groups[0].services.length).toBeGreaterThanOrEqual(1);
    expect(groups[0].firstSeen).toBeTruthy();
    expect(groups[0].lastSeen).toBeTruthy();

    // Percentage shares sum to ~100%
    const totalPct = groups.reduce((s, g) => s + g.sharePct, 0);
    expect(totalPct).toBeGreaterThan(99);
    expect(totalPct).toBeLessThanOrEqual(101);
  });
});

describe("Log Viewer & SQL Explorer — SQL Engine, Cross-File JOINs & Export", () => {
  it("loads every starter dataset as SQL tables and executes every preset JOIN/aggregation query", () => {
    for (const starter of STARTER_DATASETS) {
      const used = new Set();
      const parsed = starter.files.map((f, idx) => {
        const ds = parseLogFile({
          id: `${starter.id}_${idx}`,
          fileName: f.name,
          content: f.content,
          existingTableNames: used,
        });
        used.add(ds.tableName);
        return ds;
      });

      const db = new sqlite3.oo1.DB(":memory:", "c");
      try {
        const payloads = parsed.map(buildWorkerTablePayload);
        const tables = loadTablesIntoDb(db, payloads);
        expect(tables.length).toBe(starter.files.length);

        // Default SQL query
        const defaultRes = executeSqlQuery(sqlite3, db, starter.defaultSql);
        expect(defaultRes.error, `${starter.id} defaultSql failed`).toBeUndefined();
        expect(defaultRes.sets.length).toBe(1);
        expect(defaultRes.sets[0].rows.length).toBeGreaterThan(0);

        // Every preset query
        for (const preset of starter.presetQueries) {
          const res = executeSqlQuery(sqlite3, db, preset.sql);
          expect(res.error, `${starter.id} preset "${preset.id}" failed: ${res.error?.message}`).toBeUndefined();
          expect(res.sets.length).toBeGreaterThanOrEqual(1);
          expect(res.sets[0].rows.length).toBeGreaterThan(0);
        }

        // Verify _file and _raw metadata columns are queryable
        const metaRes = executeSqlQuery(
          sqlite3,
          db,
          `SELECT _file, LENGTH(_raw) AS raw_len FROM "${tables[0].tableName}" LIMIT 3;`,
        );
        expect(metaRes.error).toBeUndefined();
        expect(metaRes.sets[0].rows.length).toBe(3);
        expect(metaRes.sets[0].rows[0][0]).toBe(starter.files[0].name);
      } finally {
        db.close();
      }
    }
  });

  it("splits multi-statement SQL scripts accurately and reports SQL error lines", () => {
    const script = ["-- Query 1", "SELECT 1 AS a;", "", "SELECT 2 AS b;"].join("\n");
    const stmts = splitStatements(script);
    expect(stmts).toHaveLength(2);
    expect(stmts[0].line).toBe(2);
    expect(script.slice(stmts[0].start, stmts[0].end)).toBe("SELECT 1 AS a");
    expect(stmts[1].line).toBe(4);

    const db = new sqlite3.oo1.DB(":memory:", "c");
    try {
      const bad = executeSqlQuery(sqlite3, db, "SELECT 1;\nSELECT * FROM nonexistent_table;");
      expect(bad.error).toBeDefined();
      expect(bad.error?.line).toBe(2);
    } finally {
      db.close();
    }
  });

  it("exports query/log rows cleanly to CSV and JSON", () => {
    const cols = ["company", "mrr_usd", "note"];
    const rows = [
      ["Northstar, Inc.", "14500", 'Quoted "value"'],
      ["AtlasPay", null, "OK"],
    ];

    const csv = rowsToCsv(cols, rows);
    expect(csv).toContain('"Northstar, Inc.",14500,"Quoted ""value"""');
    expect(csv).toContain("AtlasPay,,OK");

    const json = JSON.parse(rowsToJson(cols, rows));
    expect(json).toEqual([
      { company: "Northstar, Inc.", mrr_usd: "14500", note: 'Quoted "value"' },
      { company: "AtlasPay", mrr_usd: null, note: "OK" },
    ]);
  });
});

describe("Log Viewer & SQL Explorer — ToolRun & Migration Spec Validation", () => {
  it("run.ts parses input text/files and returns stats, verdict, and summary", async () => {
    const result = await run({
      input: { text: STARTER_DATASETS[0].files[0].content, files: [] },
      settings: {},
      signal: new AbortController().signal,
      progress: () => {},
      writeArtifact: async () => {
        throw new Error("not used");
      },
    });

    expect(result.render).toBe("json-tree");
    expect(result.verdict?.level).toBe("error");
    expect(result.stats?.find((s) => s.label === "Files / Tables")?.value).toBe("1");

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      run({
        input: { text: STARTER_DATASETS[0].files[0].content, files: [] },
        settings: {},
        signal: aborted.signal,
        progress: () => {},
        writeArtifact: async () => {
          throw new Error("not used");
        },
      }),
    ).rejects.toThrow();
  });

  it("migration JSON passes parseToolJsonMigration and parseToolSpec with clean user-facing copy", () => {
    const migrationPath = path.resolve("tools/log-sql-explorer/migrations/20261215_01_create_log_sql_explorer.json");
    const rawText = readFileSync(migrationPath, "utf8");
    const raw = JSON.parse(rawText);

    // Ensure no internal library/engine names leak into migration copy
    expect(rawText.toLowerCase()).not.toContain("sqlite-wasm");
    expect(rawText.toLowerCase()).not.toContain("wasm");
    expect(rawText.toLowerCase()).not.toContain("codemirror");

    const migrationCheck = parseToolJsonMigration(raw);
    expect(migrationCheck.ok, migrationCheck.ok ? "" : migrationCheck.issues.join("; ")).toBe(true);

    const specData = raw.operations[0].data.spec;
    const specCheck = parseToolSpec(specData);
    expect(specCheck.ok, specCheck.ok ? "" : specCheck.issues.join("; ")).toBe(true);

    if (specCheck.ok) {
      expect(specCheck.spec.toolId).toBe("devtools.log-sql-explorer");
      expect(specCheck.spec.app).toBe("devtools");
      expect(specCheck.spec.slug).toBe("log-sql-explorer");
      expect(specCheck.spec.category).toBe("database-tools");
      expect(specCheck.spec.name).toBe("Log Viewer & SQL Explorer");
      expect(specCheck.spec.description).toBe(
        "Filter JSONL, server logs, and CSV files with error timelines and SQL queries.",
      );
    }
  });
});

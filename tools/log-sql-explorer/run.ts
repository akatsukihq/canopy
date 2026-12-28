/**
 * Headless / framework execution entry point for Log Viewer & SQL Explorer.
 * Parses uploaded files (or text input), computes error clusters and timeline summary,
 * and returns a structured ToolResult while `workspace.tsx` drives the interactive studio.
 */

import { formatBytes } from "../../utils/bytes.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { buildErrorHistogram, groupErrorRows } from "./analytics.ts";
import { parseLogFile } from "./parser.ts";
import type { NormalizedLogRow, ParsedFileDataset } from "./types.ts";

type Settings = Record<string, never>;

export const run: ToolRun<Settings> = async (ctx): Promise<ToolResult> => {
  ctx.signal.throwIfAborted();

  const datasets: ParsedFileDataset[] = [];
  const usedTableNames = new Set<string>();

  if (ctx.input.files.length > 0) {
    for (let i = 0; i < ctx.input.files.length; i++) {
      ctx.signal.throwIfAborted();
      const file = ctx.input.files[i];
      const text = await file.source.text();
      const parsed = parseLogFile({
        id: `file_${i + 1}`,
        fileName: file.name,
        content: text,
        sizeBytes: file.size,
        existingTableNames: usedTableNames,
      });
      usedTableNames.add(parsed.tableName);
      datasets.push(parsed);
    }
  } else if (ctx.input.text.trim().length > 0) {
    const parsed = parseLogFile({
      id: "file_1",
      fileName: "pasted.log",
      content: ctx.input.text,
      existingTableNames: usedTableNames,
    });
    usedTableNames.add(parsed.tableName);
    datasets.push(parsed);
  } else {
    throw new ToolError("no-files", "Drop one or more JSONL, server log, or CSV files to analyze.");
  }

  ctx.signal.throwIfAborted();

  const allRows: NormalizedLogRow[] = [];
  let totalBytes = 0;
  let totalErrors = 0;
  let totalWarnings = 0;

  for (const ds of datasets) {
    totalBytes += ds.sizeBytes;
    totalErrors += ds.errorCount;
    totalWarnings += ds.warnCount;
    for (const row of ds.rows) allRows.push(row);
  }

  const errorGroups = groupErrorRows(allRows);
  const histogram = buildErrorHistogram(allRows);

  const summary = {
    files: datasets.map((ds) => ({
      fileName: ds.fileName,
      tableName: ds.tableName,
      format: ds.format,
      rowCount: ds.rowCount,
      errorCount: ds.errorCount,
      warnCount: ds.warnCount,
      columns: ds.columns.map((c) => ({ name: c.name, type: c.sqlType })),
      warnings: ds.warnings,
    })),
    totals: {
      files: datasets.length,
      events: allRows.length,
      errors: totalErrors,
      warnings: totalWarnings,
      errorGroups: errorGroups.length,
      histogramBuckets: histogram.length,
    },
    topErrorGroups: errorGroups.slice(0, 10).map((g) => ({
      fingerprint: g.fingerprint,
      level: g.level,
      count: g.count,
      sharePct: g.sharePct,
      services: g.services,
      firstSeen: g.firstSeen,
      lastSeen: g.lastSeen,
    })),
  };

  const verdictLabel =
    totalErrors > 0
      ? `${totalErrors.toLocaleString()} ${totalErrors === 1 ? "error" : "errors"} across ${errorGroups.length} ${errorGroups.length === 1 ? "cluster" : "clusters"} in ${datasets.length} ${datasets.length === 1 ? "file" : "files"}`
      : totalWarnings > 0
        ? `${totalWarnings.toLocaleString()} ${totalWarnings === 1 ? "warning" : "warnings"} across ${allRows.length.toLocaleString()} events`
        : `Parsed ${allRows.length.toLocaleString()} events across ${datasets.length} ${datasets.length === 1 ? "file" : "files"} with 0 errors`;

  return {
    render: "json-tree",
    text: verdictLabel,
    value: summary,
    stats: [
      { label: "Files / Tables", value: String(datasets.length) },
      { label: "Events", value: allRows.length.toLocaleString() },
      { label: "Errors", value: totalErrors.toLocaleString() },
      { label: "Error Groups", value: String(errorGroups.length) },
      { label: "Size", value: formatBytes(totalBytes) },
    ],
    verdict: {
      level: totalErrors > 0 ? "error" : totalWarnings > 0 ? "warn" : "ok",
      label: verdictLabel,
    },
  };
};

export default run;

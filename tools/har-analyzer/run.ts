import { formatBytes } from "../../utils/bytes.ts";
import type { ToolResult, ToolValidationIssue } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { formatDuration, HarParseError, parseHar } from "./parser.ts";
import { sanitizeHar } from "./sanitizer.ts";

type Settings = Record<string, never>;

export const run: ToolRun<Settings> = (ctx): ToolResult => {
  ctx.signal.throwIfAborted();

  let parsed;
  try {
    parsed = parseHar(ctx.input.text);
  } catch (error) {
    if (error instanceof HarParseError) {
      throw new ToolError(error.code, error.message, error.recovery);
    }
    throw error;
  }

  ctx.signal.throwIfAborted();

  const sanitized = sanitizeHar(parsed.raw);
  const { summary } = parsed;
  const secretCount = sanitized.summary.totalFindings;
  const slowCount = summary.diagnostics.filter((flag) => flag.kind === "slow-ttfb").length;

  const issues: ToolValidationIssue[] = [];
  if (secretCount > 0) {
    issues.push({
      message: `${secretCount} potential ${secretCount === 1 ? "secret" : "secrets"} found across ${sanitized.summary.affectedEntries} ${sanitized.summary.affectedEntries === 1 ? "request" : "requests"} — redact before sharing this HAR.`,
      target: "input",
    });
  }
  for (const flag of summary.diagnostics.slice(0, 20)) {
    issues.push({
      message: `[#${flag.entryIndex + 1}] ${flag.label} — ${flag.detail}`,
      target: "input",
    });
  }

  const parts: string[] = [];
  if (secretCount > 0) parts.push(`${secretCount} ${secretCount === 1 ? "secret" : "secrets"} redacted`);
  if (summary.failedRequests > 0) {
    parts.push(`${summary.failedRequests} failed ${summary.failedRequests === 1 ? "request" : "requests"}`);
  }
  if (slowCount > 0) parts.push(`${slowCount} slow TTFB`);

  const slowestDetail = summary.slowestRequest
    ? ` Slowest: ${summary.slowestRequest.method} (${formatDuration(summary.slowestRequest.totalMs)} total, ${formatDuration(summary.slowestRequest.ttfbMs)} TTFB).`
    : "";

  const verdict =
    summary.failedRequests > 0
      ? {
          level: "error" as const,
          label: parts.join(" · "),
          detail: `Parsed ${summary.totalRequests} requests (${formatBytes(summary.totalTransferBytes)} transferred across ${summary.domains.length} ${summary.domains.length === 1 ? "host" : "hosts"}).${slowestDetail} Sanitized HAR output is ready to download.`,
        }
      : secretCount > 0 || slowCount > 0
        ? {
            level: "warn" as const,
            label: parts.join(" · "),
            detail: `Parsed ${summary.totalRequests} requests (${formatBytes(summary.totalTransferBytes)} transferred).${slowestDetail} Sensitive credentials were redacted in the exported HAR.`,
          }
        : {
            level: "ok" as const,
            label: `Clean capture · ${summary.totalRequests} ${summary.totalRequests === 1 ? "request" : "requests"} parsed`,
            detail: `${formatBytes(summary.totalTransferBytes)} transferred over ${formatDuration(summary.captureSpanMs)} with zero errors and zero detected secrets.`,
          };

  return {
    render: "code",
    code: JSON.stringify(sanitized.sanitizedHar, null, 2),
    language: "json",
    downloadName: "sanitized.har",
    verdict,
    issues,
    stats: [
      { label: "Requests", value: String(summary.totalRequests) },
      { label: "Errors (4xx/5xx)", value: String(summary.failedRequests) },
      { label: "Transfer", value: formatBytes(summary.totalTransferBytes) },
      {
        label: "Slowest",
        value: summary.slowestRequest ? formatDuration(summary.slowestRequest.totalMs) : "0 ms",
      },
      { label: "Secrets Found", value: String(secretCount) },
    ],
  };
};

export default run;

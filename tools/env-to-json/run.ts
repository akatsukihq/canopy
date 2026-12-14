import type { ToolResult, ToolValidationIssue } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";

type Direction = "auto" | "env-to-json" | "json-to-env";

type Settings = {
  readonly direction: string;
  readonly redactSecrets: boolean;
  readonly sortKeys: boolean;
  readonly includeExport: boolean;
  readonly inferTypes: boolean;
};

const SECRET_KEY_PATTERN = /SECRET|KEY|TOKEN|PASSWORD|PASS|AUTH|PRIVATE|CREDENTIAL|DATABASE_URL|DSN/i;
const REDACTED_PLACEHOLDER = "<REDACTED>";

function isSecretKey(key: string): boolean {
  return SECRET_KEY_PATTERN.test(key);
}

function detectDirection(trimmed: string): "env-to-json" | "json-to-env" {
  if (trimmed.startsWith("{")) return "json-to-env";
  return "env-to-json";
}

function unescapeDoubleQuoted(raw: string): string {
  let out = "";
  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index];
    if (ch === "\\" && index + 1 < raw.length) {
      const next = raw[index + 1];
      if (next === "n") {
        out += "\n";
        index += 1;
        continue;
      }
      if (next === "r") {
        out += "\r";
        index += 1;
        continue;
      }
      if (next === "t") {
        out += "\t";
        index += 1;
        continue;
      }
      if (next === '"' || next === "\\" || next === "$") {
        out += next;
        index += 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function stripUnquotedInlineComment(raw: string): string {
  // Inline comments in unquoted .env values begin with `#` preceded by whitespace.
  for (let index = 1; index < raw.length; index += 1) {
    if (raw[index] === "#" && /\s/.test(raw[index - 1])) {
      return raw.slice(0, index).trim();
    }
  }
  return raw.trim();
}

function parseDotenv(source: string, issues: ToolValidationIssue[]): { readonly entries: readonly [string, string][] } {
  const normalized = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const entries = new Map<string, string>();
  const length = normalized.length;
  let index = 0;
  let lineNumber = 1;

  while (index < length) {
    // Skip leading horizontal whitespace on the line
    while (index < length && (normalized[index] === " " || normalized[index] === "\t")) {
      index += 1;
    }

    // Empty line
    if (index < length && normalized[index] === "\n") {
      index += 1;
      lineNumber += 1;
      continue;
    }
    if (index >= length) break;

    // Comment line
    if (normalized[index] === "#") {
      while (index < length && normalized[index] !== "\n") index += 1;
      if (index < length && normalized[index] === "\n") {
        index += 1;
        lineNumber += 1;
      }
      continue;
    }

    const entryLine = lineNumber;

    // Optional `export ` prefix
    const exportMatch = normalized.slice(index).match(/^export[ \t]+/);
    if (exportMatch) {
      index += exportMatch[0].length;
    }

    // Read key up to `=` or newline
    const keyStart = index;
    while (index < length && normalized[index] !== "=" && normalized[index] !== "\n") {
      index += 1;
    }

    if (index >= length || normalized[index] === "\n") {
      const badLine = normalized.slice(keyStart, index).trim();
      if (badLine) {
        issues.push({
          target: "input",
          line: entryLine,
          message: `Skipped line ${entryLine} ("${badLine.slice(0, 40)}") because no '=' assignment was found.`,
        });
      }
      if (index < length && normalized[index] === "\n") {
        index += 1;
        lineNumber += 1;
      }
      continue;
    }

    const key = normalized.slice(keyStart, index).trim();
    index += 1; // skip '='

    if (!key || !/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) {
      issues.push({
        target: "input",
        line: entryLine,
        message: `Invalid environment variable name "${key || "(empty)"}" on line ${entryLine}; line skipped.`,
      });
      while (index < length && normalized[index] !== "\n") index += 1;
      if (index < length && normalized[index] === "\n") {
        index += 1;
        lineNumber += 1;
      }
      continue;
    }

    // Preserve position right after `=` so `KEY= # comment` vs `COLOR=#0066ff` are distinguished.
    const afterEquals = index;
    while (index < length && (normalized[index] === " " || normalized[index] === "\t")) {
      index += 1;
    }

    let value = "";
    const firstChar = index < length ? normalized[index] : "";

    if (firstChar === '"' || firstChar === "'" || firstChar === "`") {
      const quote = firstChar;
      index += 1;
      const valueStart = index;
      let closed = false;

      while (index < length) {
        const ch = normalized[index];
        if (ch === "\n") {
          lineNumber += 1;
          index += 1;
          continue;
        }
        if (quote === '"' && ch === "\\" && index + 1 < length) {
          if (normalized[index + 1] === "\n") lineNumber += 1;
          index += 2;
          continue;
        }
        if (ch === quote) {
          closed = true;
          break;
        }
        index += 1;
      }

      if (!closed) {
        throw new ToolError(
          "unclosed-quote",
          `Unclosed ${quote === '"' ? "double" : quote === "'" ? "single" : "backtick"} quote for "${key}" starting on line ${entryLine}.`,
          `Add a matching closing ${quote} for ${key}.`,
          { line: entryLine, column: 1 },
        );
      }

      const rawQuoted = normalized.slice(valueStart, index);
      value = quote === '"' ? unescapeDoubleQuoted(rawQuoted) : rawQuoted;
      index += 1; // skip closing quote

      // Skip trailing whitespace and optional inline comment on the closing line
      while (index < length && normalized[index] !== "\n") {
        const rest = normalized[index];
        if (rest === " " || rest === "\t") {
          index += 1;
          continue;
        }
        if (rest === "#") {
          while (index < length && normalized[index] !== "\n") index += 1;
          break;
        }
        const trailing = normalized
          .slice(index, normalized.indexOf("\n", index) === -1 ? length : normalized.indexOf("\n", index))
          .trim();
        issues.push({
          target: "input",
          line: lineNumber,
          message: `Ignored unexpected trailing characters after closing quote for "${key}": "${trailing.slice(0, 40)}".`,
        });
        while (index < length && normalized[index] !== "\n") index += 1;
        break;
      }
      if (index < length && normalized[index] === "\n") {
        index += 1;
        lineNumber += 1;
      }
    } else {
      while (index < length && normalized[index] !== "\n") {
        index += 1;
      }
      value = stripUnquotedInlineComment(normalized.slice(afterEquals, index));
      if (index < length && normalized[index] === "\n") {
        index += 1;
        lineNumber += 1;
      }
    }

    if (entries.has(key)) {
      issues.push({
        target: "input",
        line: entryLine,
        message: `Duplicate key "${key}" on line ${entryLine} — later value overwrote the earlier one.`,
      });
    }
    entries.set(key, value);
  }

  return { entries: Array.from(entries.entries()) };
}

function inferValue(raw: string): string | number | boolean | null {
  const lower = raw.toLowerCase();
  if (lower === "true") return true;
  if (lower === "false") return false;
  if (lower === "null") return null;
  // Parse standard integers and decimals, but preserve strings with leading zeros (e.g. "007", "01234").
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && (raw.includes(".") || Number.isSafeInteger(parsed))) {
      return parsed;
    }
  }
  return raw;
}

function flattenJsonObject(
  source: Record<string, unknown>,
  prefix: string,
  out: [string, string][],
  issues: ToolValidationIssue[],
): void {
  for (const [key, value] of Object.entries(source)) {
    const fullKey = prefix ? `${prefix}_${key}` : key;
    if (value === null || value === undefined) {
      out.push([fullKey, ""]);
    } else if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      out.push([fullKey, String(value)]);
    } else if (Array.isArray(value)) {
      out.push([fullKey, JSON.stringify(value)]);
      issues.push({
        target: "input",
        message: `Serialized array value for "${fullKey}" as a JSON string.`,
      });
    } else if (typeof value === "object") {
      issues.push({
        target: "input",
        message: `Flattened nested object "${fullKey}" using "_" key separators.`,
      });
      flattenJsonObject(value as Record<string, unknown>, fullKey, out, issues);
    }
  }
}

function formatEnvValue(value: string): string {
  if (value === "") return "";
  const needsQuotes =
    /[\s#"'=$`\\]/.test(value) || value.includes("\n") || value.includes("\r") || value.trim() !== value;
  if (!needsQuotes) return value;
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
  return `"${escaped}"`;
}

export const run: ToolRun<Settings> = (ctx): ToolResult => {
  const raw = ctx.input.text;
  const trimmed = raw.replace(/^\uFEFF/, "").trim();
  if (!trimmed) {
    throw new ToolError(
      "input-required",
      "Paste a .env file or a JSON object.",
      'Enter KEY=VALUE pairs or a flat JSON object like {"PORT": "3000"}.',
    );
  }

  const requestedDirection = (
    ctx.settings.direction === "env-to-json" || ctx.settings.direction === "json-to-env"
      ? ctx.settings.direction
      : "auto"
  ) as Direction;
  const direction = requestedDirection === "auto" ? detectDirection(trimmed) : requestedDirection;
  const redactSecrets = Boolean(ctx.settings.redactSecrets);
  const sortKeys = Boolean(ctx.settings.sortKeys);
  const includeExport = Boolean(ctx.settings.includeExport);
  const inferTypes = Boolean(ctx.settings.inferTypes);

  const issues: ToolValidationIssue[] = [];

  if (direction === "env-to-json") {
    const parsed = parseDotenv(raw, issues);
    if (parsed.entries.length === 0) {
      throw new ToolError(
        "no-env-entries",
        "No valid KEY=VALUE environment entries were found.",
        "Make sure each variable uses KEY=VALUE format, or switch Direction to JSON → .env.",
      );
    }

    const ordered = sortKeys ? [...parsed.entries].sort(([a], [b]) => a.localeCompare(b)) : [...parsed.entries];

    const outputObject: Record<string, unknown> = {};
    let redactedCount = 0;

    for (const [key, value] of ordered) {
      if (redactSecrets && isSecretKey(key)) {
        outputObject[key] = REDACTED_PLACEHOLDER;
        redactedCount += 1;
      } else {
        outputObject[key] = inferTypes ? inferValue(value) : value;
      }
    }

    const jsonText = JSON.stringify(outputObject, null, 2);

    return {
      render: "code",
      code: jsonText,
      language: "json",
      jsonPreview: {
        render: "json-tree",
        value: outputObject,
        text: jsonText,
        downloadName: "env.json",
      },
      downloadName: "env.json",
      issues: issues.length > 0 ? issues : undefined,
      stats: [
        { label: "Direction", value: ".env → JSON" },
        { label: "Variables", value: String(ordered.length) },
        { label: "Redacted", value: String(redactedCount) },
        { label: "Type Inference", value: inferTypes ? "On" : "Off" },
      ],
    };
  }

  // json-to-env
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(trimmed);
  } catch (error) {
    throw new ToolError(
      "json-invalid",
      `Invalid JSON input: ${error instanceof Error ? error.message : "could not parse JSON"}`,
      "Check JSON syntax (double-quoted keys, no trailing commas) or switch Direction to .env → JSON.",
    );
  }

  if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
    throw new ToolError(
      "json-object-required",
      "JSON root must be an object of key-value pairs.",
      'Wrap entries in `{ ... }`, for example `{"NODE_ENV": "production", "PORT": 3000}`.',
    );
  }

  const pairs: [string, string][] = [];
  flattenJsonObject(parsedJson as Record<string, unknown>, "", pairs, issues);

  if (pairs.length === 0) {
    throw new ToolError(
      "empty-json-object",
      "The JSON object has no keys to convert.",
      "Add at least one key-value pair to convert to .env format.",
    );
  }

  const ordered = sortKeys ? [...pairs].sort(([a], [b]) => a.localeCompare(b)) : pairs;
  let redactedCount = 0;

  const lines = ordered.map(([key, value]) => {
    const finalValue = redactSecrets && isSecretKey(key) ? ((redactedCount += 1), REDACTED_PLACEHOLDER) : value;
    const prefix = includeExport ? "export " : "";
    return `${prefix}${key}=${formatEnvValue(finalValue)}`;
  });

  return {
    render: "code",
    code: lines.join("\n"),
    language: "bash",
    downloadName: ".env",
    issues: issues.length > 0 ? issues : undefined,
    stats: [
      { label: "Direction", value: "JSON → .env" },
      { label: "Variables", value: String(ordered.length) },
      { label: "Redacted", value: String(redactedCount) },
      { label: "Export Prefix", value: includeExport ? "On" : "Off" },
    ],
  };
};

export default run;

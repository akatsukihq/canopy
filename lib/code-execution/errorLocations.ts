/**
 * Pure parser that extracts clickable source file locations (file, line, optional column,
 * optional message) from compiler and runtime output across all 13 Canopy runtimes.
 */

export type ErrorLocation = {
  readonly file: string;
  readonly line: number;
  readonly column?: number;
  readonly message?: string;
};

export type ExtractErrorLocationsOptions = {
  readonly entryFileName?: string;
  readonly knownFiles?: readonly string[];
};

const MAX_ERROR_LOCATIONS = 20;

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;

const URL_SCHEME = /^(?:https?|wss?|ftp|data|mailto):/i;
const PISTON_JOB_PREFIX = /^\/piston\/jobs\/[^/]+\//;
const LEADING_DOT_SLASH = /^(?:\.\/)+/;
const DOUBLE_GCC_EXT = /\.(c|cpp)\.\1$/i;
const PLAUSIBLE_FILE_EXT = /\.[A-Za-z][A-Za-z0-9_+#]{0,9}$/;

const INTERNAL_PATH_PATTERNS: readonly RegExp[] = [
  /^node:/i,
  /^internal\//,
  /^<[^>\n]+>$/,
  /^evalmachine\./,
  /^(?:java\.base|jdk\.[^/]+|sun\.[^/]+|javax\.[^/]+)\//,
  /^\/(?:usr\/lib|usr\/include|usr\/local\/lib|usr\/local\/go|usr\/share|lib|lib64|piston\/packages|opt)\//,
  /^\/_\/src\//,
  /(?:^|\/)(?:site-packages|dist-packages|node_modules)\//,
];

const INTERNAL_JVM_FRAME_PREFIX = /^(?:java\.base\/|java\.|javax\.|jdk\.|sun\.|com\.sun\.|kotlin\.|kotlinx\.)/;
const INTERNAL_DOTNET_FRAME_PREFIX = /^(?:System\.|Microsoft\.)/;

function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE, "");
}

function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 1 ? value : null;
}

function buildKnownFiles(options?: ExtractErrorLocationsOptions): readonly string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const add = (file: string | undefined) => {
    if (!file) return;
    const normalized = file.replaceAll("\\", "/").replace(LEADING_DOT_SLASH, "");
    if (!normalized) return;
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(normalized);
  };
  if (options?.knownFiles) {
    for (const file of options.knownFiles) add(file);
  }
  add(options?.entryFileName);
  return result;
}

function matchKnownFile(candidate: string, knownFiles: readonly string[]): string | null {
  if (knownFiles.length === 0) return null;
  const lower = candidate.toLowerCase();

  for (const known of knownFiles) {
    if (lower === known.toLowerCase()) return known;
  }

  let best: string | null = null;
  for (const known of knownFiles) {
    const suffix = "/" + known.toLowerCase();
    if (lower.endsWith(suffix) && (best === null || known.length > best.length)) {
      best = known;
    }
  }
  return best;
}

function isRuntimeInternalPath(path: string): boolean {
  for (const pattern of INTERNAL_PATH_PATTERNS) {
    if (pattern.test(path)) return true;
  }
  return false;
}

function normalizeFilePath(
  rawPath: string,
  knownFiles: readonly string[],
  entryFileName?: string,
): { readonly file: string; readonly matchedKnown: boolean } | null {
  let candidate = rawPath
    .trim()
    .replace(/^["'`]|["'`]$/g, "")
    .trim();
  if (!candidate) return null;
  if (URL_SCHEME.test(candidate)) return null;

  if (/^file:\/\//i.test(candidate)) {
    candidate = candidate.slice("file://".length);
    // Windows file URIs like file:///C:/work/main.js -> C:/work/main.js
    if (/^\/[A-Za-z]:[\\/]/.test(candidate)) {
      candidate = candidate.slice(1);
    }
  }

  candidate = candidate.replaceAll("\\", "/");

  if (isRuntimeInternalPath(candidate)) return null;

  candidate = candidate.replace(PISTON_JOB_PREFIX, "");
  candidate = candidate.replace(LEADING_DOT_SLASH, "");

  if (!candidate || isRuntimeInternalPath(candidate)) return null;

  const exactOrSuffix = matchKnownFile(candidate, knownFiles);
  if (exactOrSuffix) {
    return { file: exactOrSuffix, matchedKnown: true };
  }

  // Normalize Piston GCC's doubled extension quirk (e.g. main.c.c -> main.c, main.cpp.cpp -> main.cpp).
  if (DOUBLE_GCC_EXT.test(candidate)) {
    const dedoubled = candidate.replace(DOUBLE_GCC_EXT, ".$1");
    const matchedDedoubled = matchKnownFile(dedoubled, knownFiles);
    if (matchedDedoubled) {
      return { file: matchedDedoubled, matchedKnown: true };
    }
    const lowerDedoubled = dedoubled.toLowerCase();
    const entryLower = entryFileName?.replaceAll("\\", "/").replace(LEADING_DOT_SLASH, "").toLowerCase();
    if (
      lowerDedoubled === "main.c" ||
      lowerDedoubled === "main.cpp" ||
      lowerDedoubled.endsWith("/main.c") ||
      lowerDedoubled.endsWith("/main.cpp") ||
      (entryLower !== undefined && (lowerDedoubled === entryLower || lowerDedoubled.endsWith("/" + entryLower)))
    ) {
      candidate = dedoubled;
    }
  }

  // Reject bare numbers, non-file tokens, or unrooted whitespace phrases unless matched against knownFiles.
  if (/^\d+$/.test(candidate)) return null;
  if (/\s/.test(candidate) && !/^(?:\/|[A-Za-z]:\/)/.test(candidate)) return null;
  if (!PLAUSIBLE_FILE_EXT.test(candidate)) return null;

  return { file: candidate, matchedKnown: false };
}

type RawMatch = {
  readonly file: string;
  readonly line: string;
  readonly column?: string;
  readonly message?: string;
  readonly internalFrame?: boolean;
};

// Pattern table ordered from most specific to most general.
const PYTHON_FILE_LINE = /^\s*File "([^"\n]+)", line (-?\d+)(?:, in [^\n]+)?/;
const RUST_ARROW = /^\s*-->\s+(.+?):(-?\d+):(-?\d+)\s*$/;
const RUST_HEADER = /^(?:error|warning)(?:\[[^\]]+\])?:\s*(.+)$/;
const RUST_PANIC = /panicked at (?:'[^']*',\s*)?([^\s:,'"]+):(-?\d+):(-?\d+)/;
const BASH_LINE = /^(?:bash:\s*)?(.+?):\s*line\s+(-?\d+):\s*(.+)$/;
const PHP_DIAGNOSTIC =
  /^(?:PHP\s+)?(?:(?:Fatal |Parse |Catchable fatal )?error|Warning|Notice|Deprecated):\s*(.+?)\s+in\s+(.+?)\s+on\s+line\s+(-?\d+)\b/i;
const PHP_ON_LINE = /\bin\s+([^\s\n]+)\s+on\s+line\s+(-?\d+)\b/;
const CSHARP_STACK_FRAME = /^\s*at\s+(.+)\s+in\s+(.+?):line\s+(-?\d+)\b/;
const CSHARP_IN_LINE = /\bin\s+([^\s\n]+):line\s+(-?\d+)\b/;
const PAREN_LINE_COL_DIAG =
  /^\s*(.+?)\((-?\d+),(-?\d+)(?:,\d+,\d+)?\):\s*(?:(?:error|warning)\s+[A-Za-z]+\d+:\s*)?(.+?)(?:\s+\[[^\]]+\.csproj\])?$/;
const PHP_STACK_PAREN = /^\s*(?:#\d+\s+)?((?:file:\/\/\/|[A-Za-z]:)?[^\s():\n]+)\((-?\d+)\):(?:\s*(.*))?$/;
const NODE_STACK_PAREN = /^\s*at\s+.+\(([^()\n]+):(-?\d+):(-?\d+)\)\s*$/;
const NODE_STACK_BARE = /^\s*at\s+(?:async\s+)?(.+?):(-?\d+):(-?\d+)\s*$/;
const JVM_STACK_FRAME = /^\s*at\s+([^\s(]+)\(([^():\n]+):(-?\d+)\)\s*$/;
const TS_COLON_DASH = /^\s*(.+?):(-?\d+):(-?\d+)\s+-\s+(?:error|warning)\s+[A-Za-z]+\d+:\s*(.+)$/;
const KOTLIN_PREFIXED = /^\s*[ew]:\s+(.+?):(-?\d+):(-?\d+)(?:\s+(.+))?$/;
const RUBY_BACKTRACE = /^\s*(?:from\s+)?(.+?):(-?\d+):in\s+[`'][^`'\n]+'(?::\s*(.+))?$/;
const COLON_LINE_COL_MSG = /^\s*(.+?):(-?\d+):(-?\d+):\s*(?:(?:fatal\s+)?(?:error|warning|note):\s*)?(.+)$/;
const COLON_LINE_MSG = /^\s*(.+?):(-?\d+):\s*(?:(?:fatal\s+)?(?:error|warning):\s*)?(.+)$/;
const GO_RUNTIME_STACK = /^\s*(.+?\.go):(-?\d+)(?:\s+\+0x[0-9a-fA-F]+)?\s*$/;
const BARE_FILE_LINE = /^\s*(.+?):(-?\d+)(?::(-?\d+))?\s*$/;

function findPreviousNonEmptyLine(lines: readonly string[], index: number): string | null {
  for (let i = index - 1; i >= 0; i -= 1) {
    const trimmed = lines[i].trim();
    if (trimmed !== "") return trimmed;
  }
  return null;
}

function matchLine(line: string, lines: readonly string[], index: number): RawMatch | null {
  let m: RegExpExecArray | null;

  if ((m = PYTHON_FILE_LINE.exec(line))) {
    return { file: m[1], line: m[2] };
  }

  if ((m = RUST_ARROW.exec(line))) {
    const prev = findPreviousNonEmptyLine(lines, index);
    const header = prev ? RUST_HEADER.exec(prev) : null;
    return { file: m[1], line: m[2], column: m[3], message: header?.[1]?.trim() };
  }

  if ((m = RUST_PANIC.exec(line))) {
    return { file: m[1], line: m[2], column: m[3] };
  }

  if ((m = BASH_LINE.exec(line))) {
    return { file: m[1], line: m[2], message: m[3] };
  }

  if ((m = PHP_DIAGNOSTIC.exec(line))) {
    return { file: m[2], line: m[3], message: m[1] };
  }

  if ((m = PHP_ON_LINE.exec(line))) {
    return { file: m[1], line: m[2] };
  }

  if ((m = CSHARP_STACK_FRAME.exec(line))) {
    return {
      file: m[2],
      line: m[3],
      internalFrame: INTERNAL_DOTNET_FRAME_PREFIX.test(m[1]),
    };
  }

  if ((m = CSHARP_IN_LINE.exec(line))) {
    return { file: m[1], line: m[2] };
  }

  if ((m = PAREN_LINE_COL_DIAG.exec(line))) {
    return { file: m[1], line: m[2], column: m[3], message: m[4] };
  }

  if ((m = PHP_STACK_PAREN.exec(line))) {
    return { file: m[1], line: m[2], message: m[3] };
  }

  if ((m = NODE_STACK_PAREN.exec(line))) {
    return { file: m[1], line: m[2], column: m[3] };
  }

  if ((m = NODE_STACK_BARE.exec(line))) {
    return { file: m[1], line: m[2], column: m[3] };
  }

  if ((m = JVM_STACK_FRAME.exec(line))) {
    return {
      file: m[2],
      line: m[3],
      internalFrame: INTERNAL_JVM_FRAME_PREFIX.test(m[1]),
    };
  }

  if ((m = TS_COLON_DASH.exec(line))) {
    return { file: m[1], line: m[2], column: m[3], message: m[4] };
  }

  if ((m = KOTLIN_PREFIXED.exec(line))) {
    return { file: m[1], line: m[2], column: m[3], message: m[4] };
  }

  if ((m = RUBY_BACKTRACE.exec(line))) {
    return { file: m[1], line: m[2], message: m[3] };
  }

  if ((m = COLON_LINE_COL_MSG.exec(line))) {
    return { file: m[1], line: m[2], column: m[3], message: m[4] };
  }

  if ((m = COLON_LINE_MSG.exec(line))) {
    return { file: m[1], line: m[2], message: m[3] };
  }

  if ((m = GO_RUNTIME_STACK.exec(line))) {
    return { file: m[1], line: m[2] };
  }

  if ((m = BARE_FILE_LINE.exec(line))) {
    return { file: m[1], line: m[2], column: m[3] };
  }

  return null;
}

export function extractErrorLocations(text: string, options?: ExtractErrorLocationsOptions): readonly ErrorLocation[] {
  if (typeof text !== "string" || text.trim() === "") return [];

  const cleaned = stripAnsi(text);
  const lines = cleaned.split(/\r\n|\r|\n/);
  const knownFiles = buildKnownFiles(options);

  const locations: ErrorLocation[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < lines.length; i += 1) {
    if (locations.length >= MAX_ERROR_LOCATIONS) break;
    const rawLine = lines[i];
    if (rawLine.trim() === "") continue;

    const matched = matchLine(rawLine, lines, i);
    if (!matched) continue;

    const lineNumber = parsePositiveInt(matched.line);
    if (lineNumber === null) continue;

    const normalized = normalizeFilePath(matched.file, knownFiles, options?.entryFileName);
    if (!normalized) continue;
    if (matched.internalFrame && !normalized.matchedKnown) continue;

    const columnNumber = parsePositiveInt(matched.column);
    const dedupeKey = `${normalized.file.toLowerCase()}:${lineNumber}:${columnNumber ?? 0}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const trimmedMessage = matched.message?.trim();
    const location: ErrorLocation = {
      file: normalized.file,
      line: lineNumber,
      ...(columnNumber !== null && { column: columnNumber }),
      ...(trimmedMessage && { message: trimmedMessage }),
    };
    locations.push(location);
  }

  return locations;
}

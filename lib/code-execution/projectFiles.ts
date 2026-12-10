import { ToolError } from "@/lib/tool-framework/run";

export const MAX_PROJECT_FILES = 8;
export const MAX_CLI_ARGS = 32;
export const MAX_CLI_ARGS_BYTES = 4096;

const MAX_PROJECT_SOURCE_BYTES = 64 * 1024;
const MAX_FILE_NAME_LENGTH = 64;
const SAFE_FILE_NAME = /^[A-Za-z0-9._/-]+$/;

export type CodeProjectFile = {
  readonly name: string;
  readonly content: string;
};

const encoder = new TextEncoder();

/**
 * Validates a relative file name for a multi-file Piston project.
 * Allows 1–64 chars from `[A-Za-z0-9._/-]` with no leading/trailing slash,
 * no empty path segments (`a//b`), and no `.` or `..` traversal segments.
 */
export function isValidProjectFileName(name: string): boolean {
  if (typeof name !== "string" || name.length === 0 || name.length > MAX_FILE_NAME_LENGTH) {
    return false;
  }
  if (!SAFE_FILE_NAME.test(name)) return false;
  if (name.startsWith("/") || name.endsWith("/")) return false;
  const segments = name.split("/");
  for (const segment of segments) {
    if (segment.length === 0 || segment === "." || segment === "..") {
      return false;
    }
  }
  return true;
}

function assertValidContent(content: string, label: string): number {
  if (typeof content !== "string" || !content.isWellFormed()) {
    throw new ToolError(
      "source-encoding",
      `${label} is not valid UTF-8 text.`,
      "Remove the unsupported characters and try again.",
    );
  }
  if (content.includes("\0")) {
    throw new ToolError(
      "source-nul",
      `${label} contains a NUL character.`,
      "Remove the NUL (\\0) characters and try again.",
    );
  }
  return encoder.encode(content).byteLength;
}

/**
 * Validates the entry file plus any extra project files and returns the complete
 * ordered Piston file list `[entry, ...extraFiles]`.
 */
export function validateProjectFiles(
  entryFileName: string,
  entryContent: string,
  extraFiles?: readonly CodeProjectFile[],
): readonly CodeProjectFile[] {
  if (typeof entryContent !== "string" || entryContent.trim() === "") {
    throw new ToolError("source-required", "Write some code to run.", "Enter a program and press Run.", {
      messageRef: { key: "codeRun.source.required" },
    });
  }
  if (!isValidProjectFileName(entryFileName)) {
    throw new ToolError(
      "file-name-invalid",
      `Invalid entry file name "${entryFileName}".`,
      "Use a relative file name with letters, numbers, dots, underscores, hyphens, or subfolders.",
    );
  }

  let totalBytes = assertValidContent(entryContent, "Source code");
  if (totalBytes > MAX_PROJECT_SOURCE_BYTES) {
    throw new ToolError(
      "source-too-large",
      `Source code is larger than ${MAX_PROJECT_SOURCE_BYTES / 1024} KiB.`,
      `Shorten it to ${MAX_PROJECT_SOURCE_BYTES / 1024} KiB or less.`,
    );
  }

  const extras = extraFiles ?? [];
  if (1 + extras.length > MAX_PROJECT_FILES) {
    throw new ToolError(
      "files-too-many",
      `You can attach at most ${MAX_PROJECT_FILES} files per run.`,
      `Remove extra files so the project has ${MAX_PROJECT_FILES} files or fewer.`,
    );
  }

  const seen = new Set<string>([entryFileName.toLowerCase()]);
  const validated: CodeProjectFile[] = [{ name: entryFileName, content: entryContent }];

  for (const file of extras) {
    if (!file || typeof file.name !== "string" || !isValidProjectFileName(file.name)) {
      throw new ToolError(
        "file-name-invalid",
        `Invalid file name "${typeof file?.name === "string" ? file.name : ""}".`,
        "Use 1–64 characters from letters, numbers, '.', '_', '-', or '/' without leading slashes or '..'.",
      );
    }
    const lower = file.name.toLowerCase();
    if (seen.has(lower)) {
      throw new ToolError(
        "file-name-duplicate",
        `Duplicate file name "${file.name}".`,
        "Give every file a unique name (case-insensitive).",
      );
    }
    seen.add(lower);

    totalBytes += assertValidContent(file.content, `File "${file.name}"`);
    if (totalBytes > MAX_PROJECT_SOURCE_BYTES) {
      throw new ToolError(
        "source-too-large",
        `Combined source files exceed ${MAX_PROJECT_SOURCE_BYTES / 1024} KiB.`,
        `Shorten your files so the combined size is ${MAX_PROJECT_SOURCE_BYTES / 1024} KiB or less.`,
      );
    }
    validated.push({ name: file.name, content: file.content });
  }

  return validated;
}

/** Validates an array of CLI arguments (server-side boundary check). */
export function validateCliArgs(args: readonly string[]): readonly string[] {
  if (!Array.isArray(args)) {
    throw new ToolError(
      "args-invalid",
      "CLI arguments must be a list of strings.",
      "Check your arguments and try again.",
    );
  }
  if (args.length > MAX_CLI_ARGS) {
    throw new ToolError(
      "args-too-many",
      `At most ${MAX_CLI_ARGS} CLI arguments are allowed.`,
      `Reduce the number of arguments to ${MAX_CLI_ARGS} or fewer.`,
    );
  }
  let totalBytes = 0;
  const result: string[] = [];
  for (const arg of args) {
    if (typeof arg !== "string" || !arg.isWellFormed() || arg.includes("\0")) {
      throw new ToolError(
        "args-invalid",
        "CLI arguments contain invalid characters.",
        "Remove NUL or invalid UTF-8 characters and try again.",
      );
    }
    totalBytes += encoder.encode(arg).byteLength;
    if (totalBytes > MAX_CLI_ARGS_BYTES) {
      throw new ToolError(
        "args-too-large",
        `CLI arguments exceed the ${MAX_CLI_ARGS_BYTES / 1024} KiB limit.`,
        `Shorten your arguments to ${MAX_CLI_ARGS_BYTES / 1024} KiB or less.`,
      );
    }
    result.push(arg);
  }
  return result;
}

/**
 * Shell-like quote-aware tokenizer supporting single quotes `'...'`, double quotes
 * `"..."` (with `\"` and `\\` escapes), and whitespace separation.
 */
export function parseCliArgs(raw: string): readonly string[] {
  if (typeof raw !== "string" || !raw.isWellFormed() || raw.includes("\0")) {
    throw new ToolError(
      "args-invalid",
      "CLI arguments contain invalid characters.",
      "Remove NUL or invalid UTF-8 characters and try again.",
    );
  }

  const tokens: string[] = [];
  let i = 0;
  const len = raw.length;

  while (i < len) {
    while (i < len && /\s/.test(raw[i])) i += 1;
    if (i >= len) break;

    let current = "";
    let hasToken = false;

    while (i < len && !/\s/.test(raw[i])) {
      const ch = raw[i];
      if (ch === "'") {
        hasToken = true;
        i += 1;
        let closed = false;
        while (i < len) {
          if (raw[i] === "'") {
            closed = true;
            i += 1;
            break;
          }
          current += raw[i];
          i += 1;
        }
        if (!closed) {
          throw new ToolError(
            "args-invalid",
            "Unclosed single quote in CLI arguments.",
            "Add a matching ' quote and try again.",
          );
        }
      } else if (ch === '"') {
        hasToken = true;
        i += 1;
        let closed = false;
        while (i < len) {
          if (raw[i] === "\\" && i + 1 < len && (raw[i + 1] === '"' || raw[i + 1] === "\\")) {
            current += raw[i + 1];
            i += 2;
            continue;
          }
          if (raw[i] === '"') {
            closed = true;
            i += 1;
            break;
          }
          current += raw[i];
          i += 1;
        }
        if (!closed) {
          throw new ToolError(
            "args-invalid",
            "Unclosed double quote in CLI arguments.",
            'Add a matching " quote and try again.',
          );
        }
      } else {
        hasToken = true;
        current += ch;
        i += 1;
      }
    }

    if (hasToken) tokens.push(current);
  }

  return validateCliArgs(tokens);
}

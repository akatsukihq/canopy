import { describe, expect, test } from "vitest";

import { ansiStyleToClassName, parseAnsiSegments, stripAnsiCodes } from "@/components/code-runner/ansi.ts";
import { CODE_LANGUAGES } from "@/lib/code-execution/languages.ts";
import { buildExecuteBody } from "@/lib/code-execution/piston.ts";
import {
  isValidProjectFileName,
  MAX_CLI_ARGS,
  MAX_CLI_ARGS_BYTES,
  MAX_PROJECT_FILES,
  parseCliArgs,
  validateCliArgs,
  validateProjectFiles,
} from "@/lib/code-execution/projectFiles.ts";
import { MAX_SOURCE_BYTES } from "@/lib/code-execution/validate.ts";

describe("isValidProjectFileName", () => {
  test.each(["main.py", "utils.js", "src/helper.ts", "a/b/c-1_2.hpp", ".env", "foo..bar.py", "a".repeat(64)])(
    "accepts valid filename: %s",
    (name) => {
      expect(isValidProjectFileName(name)).toBe(true);
    },
  );

  test.each([
    "",
    "a".repeat(65),
    "/etc/passwd",
    "src/",
    "..",
    ".",
    "../secret.py",
    "a/../b.py",
    "a/./b.py",
    "a//b.py",
    "a\\b.py",
    "bad name.py",
    "bad\0name.py",
    "bad\nname.py",
    "file$1.py",
  ])("rejects invalid filename: %j", (name) => {
    expect(isValidProjectFileName(name)).toBe(false);
  });
});

describe("validateProjectFiles", () => {
  test("returns entry file followed by extra files", () => {
    const files = validateProjectFiles("main.py", "import helper\n", [
      { name: "helper.py", content: "VALUE = 42\n" },
      { name: "data/items.txt", content: "" },
    ]);
    expect(files).toEqual([
      { name: "main.py", content: "import helper\n" },
      { name: "helper.py", content: "VALUE = 42\n" },
      { name: "data/items.txt", content: "" },
    ]);
  });

  test("rejects blank entry source", () => {
    expect(() => validateProjectFiles("main.py", "   \n", [])).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "source-required" }),
    );
  });

  test("rejects traversal and invalid extra filenames", () => {
    expect(() => validateProjectFiles("main.py", "print(1)", [{ name: "../escape.py", content: "x" }])).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "file-name-invalid" }),
    );
  });

  test("rejects duplicate filenames case-insensitively (including entry file)", () => {
    expect(() => validateProjectFiles("main.py", "print(1)", [{ name: "MAIN.PY", content: "x" }])).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "file-name-duplicate" }),
    );

    expect(() =>
      validateProjectFiles("main.py", "print(1)", [
        { name: "util.py", content: "a = 1" },
        { name: "Util.py", content: "a = 2" },
      ]),
    ).toThrowError(expect.objectContaining({ name: "ToolError", code: "file-name-duplicate" }));
  });

  test("enforces MAX_PROJECT_FILES cap", () => {
    const atLimit = Array.from({ length: MAX_PROJECT_FILES - 1 }, (_, i) => ({
      name: `f${i}.py`,
      content: "x = 1",
    }));
    expect(validateProjectFiles("main.py", "print(1)", atLimit)).toHaveLength(MAX_PROJECT_FILES);

    const overLimit = [...atLimit, { name: "extra.py", content: "x = 2" }];
    expect(() => validateProjectFiles("main.py", "print(1)", overLimit)).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "files-too-many" }),
    );
  });

  test("enforces combined 64 KiB byte limit across all files", () => {
    const half = "a".repeat(MAX_SOURCE_BYTES / 2);
    expect(() => validateProjectFiles("main.py", half, [{ name: "helper.py", content: half }])).not.toThrow();

    expect(() => validateProjectFiles("main.py", half, [{ name: "helper.py", content: `${half}b` }])).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "source-too-large" }),
    );
  });

  test("rejects NUL bytes and lone surrogates in extra files", () => {
    expect(() => validateProjectFiles("main.py", "print(1)", [{ name: "a.py", content: "x\0y" }])).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "source-nul" }),
    );

    expect(() => validateProjectFiles("main.py", "print(1)", [{ name: "a.py", content: "\ud800" }])).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "source-encoding" }),
    );
  });
});

describe("parseCliArgs and validateCliArgs", () => {
  test("parses whitespace, single quotes, double quotes, and escapes", () => {
    expect(parseCliArgs("")).toEqual([]);
    expect(parseCliArgs("   \t\n  ")).toEqual([]);
    expect(parseCliArgs("--flag \"hello world\" 'single quoted' plain")).toEqual([
      "--flag",
      "hello world",
      "single quoted",
      "plain",
    ]);
    expect(parseCliArgs('"escaped \\"quote\\" and \\\\ slash"')).toEqual(['escaped "quote" and \\ slash']);
    expect(parseCliArgs('--name="Ada Lovelace" "" \'\'')).toEqual(["--name=Ada Lovelace", "", ""]);
    expect(parseCliArgs("'back\\slash stays literal'")).toEqual(["back\\slash stays literal"]);
  });

  test("rejects unclosed quotes", () => {
    expect(() => parseCliArgs('--flag "unterminated')).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "args-invalid" }),
    );
    expect(() => parseCliArgs("one 'two")).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "args-invalid" }),
    );
  });

  test("rejects NUL and malformed UTF-8", () => {
    expect(() => parseCliArgs("a\0b")).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "args-invalid" }),
    );
    expect(() => parseCliArgs("a\ud800")).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "args-invalid" }),
    );
    expect(() => validateCliArgs(["ok", "bad\0"])).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "args-invalid" }),
    );
  });

  test("enforces arg count and byte limits", () => {
    const exactArgs = Array.from({ length: MAX_CLI_ARGS }, (_, i) => `a${i}`);
    expect(parseCliArgs(exactArgs.join(" "))).toHaveLength(MAX_CLI_ARGS);

    const tooMany = [...exactArgs, "overflow"];
    expect(() => parseCliArgs(tooMany.join(" "))).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "args-too-many" }),
    );
    expect(() => validateCliArgs(tooMany)).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "args-too-many" }),
    );

    expect(parseCliArgs("x".repeat(MAX_CLI_ARGS_BYTES))).toEqual(["x".repeat(MAX_CLI_ARGS_BYTES)]);
    expect(() => parseCliArgs("x".repeat(MAX_CLI_ARGS_BYTES + 1))).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "args-too-large" }),
    );
  });
});

describe("buildExecuteBody with multi-file and CLI args", () => {
  const python = CODE_LANGUAGES["python-compiler"];

  test("keeps exact original keys when files and args are omitted or empty", () => {
    const body = buildExecuteBody(python, { source: "print(1)", stdin: "" });
    expect(Object.keys(body).sort()).toEqual(["files", "language", "stdin", "version"]);
    expect(body.files).toEqual([{ name: "main.py", content: "print(1)" }]);

    const withEmpty = buildExecuteBody(python, { source: "print(1)", stdin: "", files: [], args: [] });
    expect(withEmpty).toEqual(body);
  });

  test("includes multiple files and args when provided", () => {
    const body = buildExecuteBody(python, {
      source: "import helper",
      stdin: "in",
      files: [
        { name: "main.py", content: "import helper" },
        { name: "helper.py", content: "x = 1" },
      ],
      args: ["--verbose", "hello world"],
    });
    expect(body).toEqual({
      language: "python",
      version: python.version,
      files: [
        { name: "main.py", content: "import helper" },
        { name: "helper.py", content: "x = 1" },
      ],
      stdin: "in",
      args: ["--verbose", "hello world"],
    });
  });
});

describe("parseAnsiSegments", () => {
  test("parses foreground colors, bold/dim/italic/underline, and resets", () => {
    const segments = parseAnsiSegments("\x1b[1;32mPASS\x1b[0m \x1b[91;4mFAIL\x1b[39m plain\x1b[0m");
    expect(segments).toEqual([
      { text: "PASS", style: { bold: true, color: "green" } },
      { text: " ", style: {} },
      { text: "FAIL", style: { color: "bright-red", underline: true } },
      { text: " plain", style: { underline: true } },
    ]);

    expect(ansiStyleToClassName(segments[0].style, "text-foreground")).toBe("text-emerald-700 font-semibold");
    expect(ansiStyleToClassName(segments[1].style, "text-foreground")).toBe("text-foreground");
  });

  test("handles dim, italic, selective resets (22/23/24), and extended color skips", () => {
    const segments = parseAnsiSegments("\x1b[2;3msoft\x1b[22m still-italic\x1b[23m \x1b[38;2;1;2;3mrgb-safe\x1b[0m");
    expect(segments).toEqual([
      { text: "soft", style: { dim: true, italic: true } },
      { text: " still-italic", style: { italic: true } },
      { text: " rgb-safe", style: {} },
    ]);
  });

  test("strips non-SGR escapes (clear screen, cursor, OSC) and preserves raw HTML as text", () => {
    const raw = "\x1b]0;Window Title\x07\x1b[2J\x1b[H\x1b[34m<script>alert(1)</script>\x1b[0m";
    expect(parseAnsiSegments(raw)).toEqual([{ text: "<script>alert(1)</script>", style: { color: "blue" } }]);
    expect(stripAnsiCodes(raw)).toBe("<script>alert(1)</script>");
  });
});

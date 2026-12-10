import { describe, expect, test } from "vitest";

import { extractErrorLocations } from "@/lib/code-execution/errorLocations.ts";

describe("extractErrorLocations across all 13 Canopy compiler runtimes", () => {
  test("1. Python tracebacks, SyntaxError, and internal frame filtering", () => {
    const traceback = [
      "Traceback (most recent call last):",
      '  File "<frozen importlib._bootstrap>", line 1007, in _find_and_load',
      '  File "/piston/jobs/550e8400-e29b-41d4-a716-446655440000/main.py", line 12, in <module>',
      "    run()",
      '  File "utils.py", line 4, in foo',
      "    return 1 / 0",
      '  File "/usr/lib/python3.12/json/decoder.py", line 355, in raw_decode',
      "ZeroDivisionError: division by zero",
    ].join("\n");

    expect(extractErrorLocations(traceback, { entryFileName: "main.py", knownFiles: ["main.py", "utils.py"] })).toEqual(
      [
        { file: "main.py", line: 12 },
        { file: "utils.py", line: 4 },
      ],
    );

    const syntaxError = [
      '  File "/piston/jobs/abc/main.py", line 3',
      "    if True",
      "           ^",
      "SyntaxError: expected ':'",
    ].join("\n");

    expect(extractErrorLocations(syntaxError, { entryFileName: "main.py" })).toEqual([{ file: "main.py", line: 3 }]);
  });

  test("2 & 3. GCC / Clang C & C++ including Piston main.c.c and main.cpp.cpp normalization", () => {
    const gccC = [
      "main.c:12:5: error: expected ';' before 'return'",
      "main.c.c:18:9: warning: unused variable 'x' [-Wunused-variable]",
      "/piston/jobs/abc123/utils.h:4:1: error: unknown type name 'bad_t'",
      "/piston/jobs/abc123/helper.c.c:7:2: error: undeclared identifier 'y'",
      "/usr/include/stdio.h:42:1: note: declared here",
    ].join("\n");

    expect(
      extractErrorLocations(gccC, {
        entryFileName: "main.c",
        knownFiles: ["main.c", "utils.h", "helper.c"],
      }),
    ).toEqual([
      { file: "main.c", line: 12, column: 5, message: "expected ';' before 'return'" },
      { file: "main.c", line: 18, column: 9, message: "unused variable 'x' [-Wunused-variable]" },
      { file: "utils.h", line: 4, column: 1, message: "unknown type name 'bad_t'" },
      { file: "helper.c", line: 7, column: 2, message: "undeclared identifier 'y'" },
    ]);

    const gccCpp = "main.cpp.cpp:8:3: fatal error: missing.hpp: No such file or directory";
    expect(extractErrorLocations(gccCpp)).toEqual([
      { file: "main.cpp", line: 8, column: 3, message: "missing.hpp: No such file or directory" },
    ]);
  });

  test("4. Rust rustc arrows and runtime panics", () => {
    const rustOut = [
      "error[E0308]: mismatched types",
      " --> main.rs:7:12",
      "  |",
      '7 |     let x: i32 = "hi";',
      "  |                  ^^^^ expected `i32`, found `&str`",
      "",
      "warning: unused variable: `y`",
      " --> src/helper.rs:3:5",
    ].join("\n");

    expect(
      extractErrorLocations(rustOut, { entryFileName: "main.rs", knownFiles: ["main.rs", "src/helper.rs"] }),
    ).toEqual([
      { file: "main.rs", line: 7, column: 12, message: "mismatched types" },
      { file: "src/helper.rs", line: 3, column: 5, message: "unused variable: `y`" },
    ]);

    const panicOut = "thread 'main' panicked at main.rs:5:9:\nindex out of bounds";
    expect(extractErrorLocations(panicOut, { entryFileName: "main.rs" })).toEqual([
      { file: "main.rs", line: 5, column: 9 },
    ]);
  });

  test("5. TypeScript parenthesized and colon-dash formats", () => {
    const tsOut = [
      "main.ts(9,14): error TS2322: Type 'string' is not assignable to type 'number'.",
      "src/utils.ts:3:5 - error TS2304: Cannot find name 'missing'.",
    ].join("\n");

    expect(extractErrorLocations(tsOut, { entryFileName: "main.ts", knownFiles: ["main.ts", "src/utils.ts"] })).toEqual(
      [
        { file: "main.ts", line: 9, column: 14, message: "Type 'string' is not assignable to type 'number'." },
        { file: "src/utils.ts", line: 3, column: 5, message: "Cannot find name 'missing'." },
      ],
    );
  });

  test("6. Java javac diagnostics and runtime stack traces (skipping java.base internals)", () => {
    const javacOut = "Main.java:10: error: ';' expected\nHelper.java:4: warning: [deprecation] old()";
    expect(extractErrorLocations(javacOut, { knownFiles: ["Main.java", "Helper.java"] })).toEqual([
      { file: "Main.java", line: 10, message: "';' expected" },
      { file: "Helper.java", line: 4, message: "[deprecation] old()" },
    ]);

    const stack = [
      'Exception in thread "main" java.lang.ArithmeticException: / by zero',
      "\tat Helper.run(Helper.java:4)",
      "\tat Main.main(Main.java:10)",
      "\tat java.base/java.lang.Thread.run(Thread.java:1583)",
    ].join("\n");

    expect(extractErrorLocations(stack, { knownFiles: ["Main.java", "Helper.java"] })).toEqual([
      { file: "Helper.java", line: 4 },
      { file: "Main.java", line: 10 },
    ]);
  });

  test("7. Kotlin compile errors (classic + 2.x e: format) and stack traces", () => {
    const kotlinOut = [
      "Main.kt:5:8: error: unresolved reference: foo",
      "e: file:///piston/jobs/xyz/Helper.kt:11:3 Unresolved reference 'bar'.",
      "\tat MainKt.main(Main.kt:5)",
      "\tat kotlin.text.StringsKt.toInt(StringNumberConversions.kt:110)",
    ].join("\n");

    expect(extractErrorLocations(kotlinOut, { knownFiles: ["Main.kt", "Helper.kt"] })).toEqual([
      { file: "Main.kt", line: 5, column: 8, message: "unresolved reference: foo" },
      { file: "Helper.kt", line: 11, column: 3, message: "Unresolved reference 'bar'." },
      { file: "Main.kt", line: 5 },
    ]);
  });

  test("8. Node.js / JavaScript syntax headers, stack frames, file:// URIs, and internal skipping", () => {
    const nodeOut = [
      "/piston/jobs/550e8400/main.js:14",
      "throw new Error('boom');",
      "^",
      "",
      "Error: boom",
      "    at foo (/piston/jobs/550e8400/utils.js:8:12)",
      "    at file:///piston/jobs/550e8400/main.js:3:5",
      "    at Module._compile (node:internal/modules/cjs/loader:1358:14)",
      "    at node:internal/modules/run_main:123:5",
      "    at internal/main/run_main_module.js:17:47",
    ].join("\n");

    expect(extractErrorLocations(nodeOut, { entryFileName: "main.js", knownFiles: ["main.js", "utils.js"] })).toEqual([
      { file: "main.js", line: 14 },
      { file: "utils.js", line: 8, column: 12 },
      { file: "main.js", line: 3, column: 5 },
    ]);
  });

  test("9. Go compiler diagnostics and runtime stack traces", () => {
    const goOut = [
      "# command-line-arguments",
      "./main.go:11:2: undefined: x",
      "helper.go:5:10: syntax error: unexpected newline",
      "\t/usr/local/go/src/runtime/panic.go:770 +0x132",
      "\t/piston/jobs/abc/main.go:22 +0x38",
    ].join("\n");

    expect(extractErrorLocations(goOut, { entryFileName: "main.go", knownFiles: ["main.go", "helper.go"] })).toEqual([
      { file: "main.go", line: 11, column: 2, message: "undefined: x" },
      { file: "helper.go", line: 5, column: 10, message: "syntax error: unexpected newline" },
      { file: "main.go", line: 22 },
    ]);
  });

  test("10. C# / Roslyn compile errors and runtime :line stack frames", () => {
    const csharpOut = [
      "Program.cs(6,9): error CS1002: ; expected [/piston/jobs/abc/app.csproj]",
      "   at Program.Main() in /piston/jobs/abc/Program.cs:line 12",
      "   at System.Int32.Parse(String s) in /_/src/libraries/System.Private.CoreLib/Int32.cs:line 99",
      "in /piston/jobs/abc/Helper.cs:line 4",
    ].join("\n");

    expect(
      extractErrorLocations(csharpOut, { entryFileName: "Program.cs", knownFiles: ["Program.cs", "Helper.cs"] }),
    ).toEqual([
      { file: "Program.cs", line: 6, column: 9, message: "; expected" },
      { file: "Program.cs", line: 12 },
      { file: "Helper.cs", line: 4 },
    ]);
  });

  test("11. PHP on-line diagnostics and stack trace entries", () => {
    const phpOut = [
      "Parse error: syntax error, unexpected '}' in /piston/jobs/abc/main.php on line 5",
      "Fatal error: Uncaught Exception in /piston/jobs/abc/utils.php on line 9",
      "#0 /piston/jobs/abc/main.php(12): divide(1, 0)",
      "main.php(15):",
    ].join("\n");

    expect(extractErrorLocations(phpOut, { entryFileName: "main.php", knownFiles: ["main.php", "utils.php"] })).toEqual(
      [
        { file: "main.php", line: 5, message: "syntax error, unexpected '}'" },
        { file: "utils.php", line: 9, message: "Uncaught Exception" },
        { file: "main.php", line: 12, message: "divide(1, 0)" },
        { file: "main.php", line: 15 },
      ],
    );
  });

  test("12. Ruby backtraces and syntax errors", () => {
    const rubyOut = [
      "main.rb:4:in `<main>': undefined local variable or method `foo' (NameError)",
      "\tfrom /piston/jobs/abc/utils.rb:11:in 'run'",
      "/piston/jobs/abc/utils.rb:9: syntax error, unexpected end-of-input",
    ].join("\n");

    expect(extractErrorLocations(rubyOut, { entryFileName: "main.rb", knownFiles: ["main.rb", "utils.rb"] })).toEqual([
      { file: "main.rb", line: 4, message: "undefined local variable or method `foo' (NameError)" },
      { file: "utils.rb", line: 11 },
      { file: "utils.rb", line: 9, message: "syntax error, unexpected end-of-input" },
    ]);
  });

  test("13. Bash line diagnostics", () => {
    const bashOut = [
      "main.sh: line 6: nonexistent: command not found",
      "bash: /piston/jobs/abc/utils.sh: line 12: unexpected EOF while looking for matching `\"'",
    ].join("\n");

    expect(extractErrorLocations(bashOut, { entryFileName: "main.sh", knownFiles: ["main.sh", "utils.sh"] })).toEqual([
      { file: "main.sh", line: 6, message: "nonexistent: command not found" },
      { file: "utils.sh", line: 12, message: "unexpected EOF while looking for matching `\"'" },
    ]);
  });
});

describe("extractErrorLocations edge cases", () => {
  test("strips ANSI escape sequences before parsing", () => {
    const colored = [
      "\x1b[1;31merror[E0425]\x1b[0m: cannot find value `x` in this scope",
      " \x1b[1;34m-->\x1b[0m \x1b[4mmain.rs:7:12\x1b[0m",
      "\x1b[1mmain.c:12:5:\x1b[0m \x1b[1;31merror:\x1b[0m expected ';'",
    ].join("\n");

    expect(extractErrorLocations(colored)).toEqual([
      { file: "main.rs", line: 7, column: 12, message: "cannot find value `x` in this scope" },
      { file: "main.c", line: 12, column: 5, message: "expected ';'" },
    ]);
  });

  test("normalizes multi-file paths case-insensitively and prefers longest known suffix", () => {
    const out = [
      '  File "/workspace/project/UTILS.PY", line 9, in helper',
      "  --> /workspace/project/src/helper.rs:3:5",
      "/workspace/project/MATH.H:4:1: error: bad header",
      "\tat Helper.run(helper.java:14)",
    ].join("\n");

    expect(
      extractErrorLocations(out, {
        knownFiles: ["utils.py", "helper.rs", "src/helper.rs", "math.h", "Helper.java"],
      }),
    ).toEqual([
      { file: "utils.py", line: 9 },
      { file: "src/helper.rs", line: 3, column: 5 },
      { file: "math.h", line: 4, column: 1, message: "bad header" },
      { file: "Helper.java", line: 14 },
    ]);
  });

  test("normalizes Windows backslash paths and file:///C:/ URIs", () => {
    const out = [
      '  File "C:\\Users\\dev\\proj\\utils.py", line 8, in calc',
      " --> src\\helper.rs:3:5",
      "    at run (file:///C:/Users/dev/proj/main.js:11:4)",
      "C:\\work\\Program.cs(6,9): error CS1002: ; expected",
    ].join("\n");

    expect(
      extractErrorLocations(out, {
        knownFiles: ["utils.py", "src/helper.rs", "main.js", "Program.cs"],
      }),
    ).toEqual([
      { file: "utils.py", line: 8 },
      { file: "src/helper.rs", line: 3, column: 5 },
      { file: "main.js", line: 11, column: 4 },
      { file: "Program.cs", line: 6, column: 9, message: "; expected" },
    ]);

    // Without knownFiles, backslashes are still converted to forward slashes.
    expect(extractErrorLocations(" --> src\\helper.rs:3:5")).toEqual([{ file: "src/helper.rs", line: 3, column: 5 }]);
  });

  test("deduplicates by (file.toLowerCase(), line, column ?? 0) preserving first-seen order", () => {
    const out = [
      "main.c:12:5: error: first error",
      "MAIN.C:12:5: warning: duplicate same location",
      "main.c:12:9: error: different column",
      "main.c:15:1: error: later line",
      "main.c.c:12:5: error: normalized duplicate",
    ].join("\n");

    expect(extractErrorLocations(out, { entryFileName: "main.c" })).toEqual([
      { file: "main.c", line: 12, column: 5, message: "first error" },
      { file: "main.c", line: 12, column: 9, message: "different column" },
      { file: "main.c", line: 15, column: 1, message: "later line" },
    ]);
  });

  test("ignores zero, negative, and NaN line numbers and omits zero columns", () => {
    const out = [
      "main.c:0:5: error: zero line",
      "main.c:-3:5: error: negative line",
      "main.c:NaN:5: error: NaN line",
      '  File "main.py", line 0, in bad',
      "main.c:7:0: error: zero column kept as line-only",
    ].join("\n");

    expect(extractErrorLocations(out, { entryFileName: "main.c" })).toEqual([
      { file: "main.c", line: 7, message: "zero column kept as line-only" },
    ]);
  });

  test("returns [] for empty, whitespace, plain output, URLs, and timestamps", () => {
    expect(extractErrorLocations("")).toEqual([]);
    expect(extractErrorLocations("   \n\t  ")).toEqual([]);
    expect(
      extractErrorLocations(
        [
          "Hello, world!",
          "12:34:56 INFO Server started",
          "Listening on http://localhost:3000/api",
          "Elapsed: 1:23:45",
          "Result: 42",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  test("caps results cleanly at 20 locations", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `main.c:${i + 1}:1: error: err ${i + 1}`);
    const results = extractErrorLocations(lines.join("\n"), { entryFileName: "main.c" });
    expect(results).toHaveLength(20);
    expect(results[0]).toEqual({ file: "main.c", line: 1, column: 1, message: "err 1" });
    expect(results[19]).toEqual({ file: "main.c", line: 20, column: 1, message: "err 20" });
  });
});

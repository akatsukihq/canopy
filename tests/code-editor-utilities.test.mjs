import { strFromU8, unzipSync } from "fflate";
import { describe, expect, test } from "vitest";

import {
  browserPrefsStorage,
  DEFAULT_EDITOR_PREFS,
  EDITOR_FONT_SIZES,
  loadEditorPrefs,
  saveEditorPrefs,
} from "@/lib/code-execution/editorPrefs.ts";
import { canFormatCodeLanguage, formatCodeSnippet } from "@/lib/devtools/shared/code-format.ts";
import { createProjectZip, toZipFileName } from "@/lib/code-execution/projectZip.ts";

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe("editorPrefs", () => {
  test("returns default values when storage is null or empty", () => {
    expect(DEFAULT_EDITOR_PREFS).toEqual({ theme: "light", fontSize: 14 });
    expect(EDITOR_FONT_SIZES).toEqual([12, 14, 16]);
    expect(loadEditorPrefs(null)).toEqual(DEFAULT_EDITOR_PREFS);
    expect(loadEditorPrefs(createMemoryStorage())).toEqual(DEFAULT_EDITOR_PREFS);
    expect(browserPrefsStorage()).toBeNull();
  });

  test("round-trips valid preferences through storage", () => {
    const storage = createMemoryStorage();
    for (const theme of ["light", "dark"]) {
      for (const fontSize of EDITOR_FONT_SIZES) {
        saveEditorPrefs(storage, { theme, fontSize });
        expect(loadEditorPrefs(storage)).toEqual({ theme, fontSize });
      }
    }
  });

  test("falls back cleanly on corrupt JSON or non-object JSON", () => {
    for (const bad of ["{not-json", "null", "[]", "42", '"dark"', "true", ""]) {
      const storage = createMemoryStorage({ "canopy:code-editor-prefs": bad });
      expect(loadEditorPrefs(storage)).toEqual(DEFAULT_EDITOR_PREFS);
    }
  });

  test("falls back per-field on invalid theme or unsupported fontSize", () => {
    const badTheme = createMemoryStorage({
      "canopy:code-editor-prefs": JSON.stringify({ theme: "solarized", fontSize: 16 }),
    });
    expect(loadEditorPrefs(badTheme)).toEqual({ theme: "light", fontSize: 16 });

    for (const invalidSize of [10, 13, 18, 0, -4, "14", null, {}]) {
      const badSize = createMemoryStorage({
        "canopy:code-editor-prefs": JSON.stringify({ theme: "dark", fontSize: invalidSize }),
      });
      expect(loadEditorPrefs(badSize)).toEqual({ theme: "dark", fontSize: 14 });
    }
  });

  test("handles throwing storage methods without throwing (private browsing / quota exceeded)", () => {
    const throwingStorage = {
      getItem() {
        throw new Error("SecurityError: storage blocked");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
      removeItem() {
        throw new Error("SecurityError");
      },
    };
    expect(loadEditorPrefs(throwingStorage)).toEqual(DEFAULT_EDITOR_PREFS);
    expect(() => saveEditorPrefs(throwingStorage, { theme: "dark", fontSize: 16 })).not.toThrow();
    expect(() => saveEditorPrefs(null, { theme: "dark", fontSize: 16 })).not.toThrow();
  });
});

describe("canFormatCodeLanguage and formatCodeSnippet", () => {
  test("reports supported and unsupported languages accurately", () => {
    for (const lang of [
      "html",
      "HTML",
      " css ",
      "javascript",
      "js",
      "jsx",
      "typescript",
      "ts",
      "tsx",
      "json",
      "xml",
      "svg",
      "sql",
    ]) {
      expect(canFormatCodeLanguage(lang)).toBe(true);
      expect(canFormatCodeLanguage(lang)).toBe(true);
    }
    for (const lang of ["python", "ruby", "bash", "plaintext", "c", "cpp", "rust", "go", ""]) {
      expect(canFormatCodeLanguage(lang)).toBe(false);
      expect(canFormatCodeLanguage(lang)).toBe(false);
    }
  });

  test("returns null for unsupported languages and empty or whitespace-only input", () => {
    expect(formatCodeSnippet("print(1)", "python")).toBeNull();
    expect(formatCodeSnippet("puts 'hi'", "ruby")).toBeNull();
    expect(formatCodeSnippet("echo hi", "bash")).toBeNull();
    expect(formatCodeSnippet("hello", "plaintext")).toBeNull();
    expect(formatCodeSnippet("hello", "")).toBeNull();
    expect(formatCodeSnippet("", "json")).toBeNull();
    expect(formatCodeSnippet("   \n\t  ", "javascript")).toBeNull();
    expect(formatCodeSnippet("   ", "html")).toBeNull();
    expect(formatCodeSnippet("   ", "css")).toBeNull();
    expect(formatCodeSnippet("   ", "sql")).toBeNull();
    expect(formatCodeSnippet("   ", "xml")).toBeNull();
    expect(formatCodeSnippet("   ", "tsx")).toBeNull();
  });

  test("formats valid JSON and returns null on invalid JSON without throwing", () => {
    expect(formatCodeSnippet('{"a":1,"b":[true,null,{"c":"x"}]}', "json")).toBe(
      '{\n  "a": 1,\n  "b": [\n    true,\n    null,\n    {\n      "c": "x"\n    }\n  ]\n}',
    );
    expect(formatCodeSnippet("{bad json", "json")).toBeNull();
    expect(formatCodeSnippet('{"trailing": 1,}', "json")).toBeNull();
  });

  test("formats HTML with nested tags, void tags, comments, raw blocks, and quoted > attributes", () => {
    const input =
      '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Demo</title><style>.a { color: red; }</style></head>' +
      '<body><!-- hero --><div data-expr="a > b"><p>Hello<br><img src="x.png" alt="a > b"><input type="text" /></p>' +
      '<pre>  keep\n    spaces  </pre><script>if (a < b && c > d) { console.log("ok"); }</script></div></body></html>';

    const formatted = formatCodeSnippet(input, "html");
    expect(formatted).not.toBeNull();
    expect(formatted).toContain("<!DOCTYPE html>");
    expect(formatted).toContain('    <meta charset="utf-8">');
    expect(formatted).toContain("    <style>.a { color: red; }</style>");
    expect(formatted).toContain("    <!-- hero -->");
    expect(formatted).toContain('    <div data-expr="a > b">');
    expect(formatted).toContain('        <img src="x.png" alt="a > b">');
    expect(formatted).toContain('        <input type="text" />');
    expect(formatted).toContain("      <pre>  keep\n    spaces  </pre>");
    expect(formatted).toContain('      <script>if (a < b && c > d) { console.log("ok"); }</script>');
    expect(formatted?.endsWith("</html>")).toBe(true);
  });

  test("formats CSS including nested @media, strings with braces/semicolons, comments, and empty rules", () => {
    const input = '/* header */ @media (max-width: 600px){.card{content: "a { b };";color: red;}.empty{}}';
    const formatted = formatCodeSnippet(input, "css");
    expect(formatted).toBe(
      [
        "@media (max-width: 600px) {",
        "  .card {",
        '    content: "a { b };";',
        "    color: red;",
        "  }",
        "  .empty {",
        "  }",
        "}",
      ].join("\n"),
    );

    // Unfinished strings/comments fail safely with null.
    expect(formatCodeSnippet('.a { content: "unterminated', "css")).toBeNull();
    expect(formatCodeSnippet("/* unfinished comment", "css")).toBeNull();
  });

  test("formats JavaScript with nested blocks, strings/template literals, and comments", () => {
    const input =
      '// greet helper\nfunction greet(name){const msg = "hello {world};";/* keep */const tpl = `hi ${name};`;return msg + tpl;}';
    const formatted = formatCodeSnippet(input, "javascript");
    expect(formatted).not.toBeNull();
    expect(formatted).toContain("// greet helper");
    expect(formatted).toContain("/* keep */");
    expect(formatted).toContain('"hello {world};"');
    expect(formatted).toContain("`hi ${name};`");
    expect(formatted).toContain('function greet(name) {\n  const msg = "hello {world};";');

    // Syntax error returns null rather than throwing or corrupting code.
    expect(formatCodeSnippet("function ( { broken", "javascript")).toBeNull();
  });

  test("formats TypeScript with interfaces, type annotations, template literals, and comments", () => {
    const input =
      "// user model\ninterface User{name: string;age: number;}function greet(u: User): string{const s = `Hi ${u.name};`;return s;}";
    const formatted = formatCodeSnippet(input, "typescript");
    expect(formatted).not.toBeNull();
    expect(formatted).toContain("// user model");
    expect(formatted).toContain("interface User {");
    expect(formatted).toContain("  name: string;");
    expect(formatted).toContain("  age: number;");
    expect(formatted).toContain("function greet(u: User): string {");
    expect(formatted).toContain("`Hi ${u.name};`");

    expect(formatCodeSnippet("interface {{{ broken", "typescript")).toBeNull();
  });

  test("formats JSX and TSX with components, inline expressions, and type annotations", () => {
    const jsxInput =
      'import { useState } from "react";export default function Counter({ initial }){const [n, setN] = useState(initial);return (<div className="box"><h1>Count: {n}</h1><button onClick={() => setN(n + 1)}>Add</button></div>);}';
    const jsxFormatted = formatCodeSnippet(jsxInput, "jsx");
    expect(jsxFormatted).not.toBeNull();
    expect(jsxFormatted).toContain('import { useState } from "react";');
    expect(jsxFormatted).toContain('<div className="box">');
    expect(jsxFormatted).toContain("<h1>Count: {n}</h1>");
    expect(jsxFormatted).toContain("<button onClick={() => setN(n + 1)}>Add</button>");
    expect(formatCodeSnippet(jsxFormatted, "jsx")).toBe(jsxFormatted);

    const tsxInput =
      "interface Props{title: string;count: number;}export function Card({ title, count }: Props){return (<section><header>{title}</header><p>Total: {count}</p></section>);}";
    const tsxFormatted = formatCodeSnippet(tsxInput, "tsx");
    expect(tsxFormatted).not.toBeNull();
    expect(tsxFormatted).toContain("interface Props {");
    expect(tsxFormatted).toContain("  title: string;");
    expect(tsxFormatted).toContain("<section>");
    expect(tsxFormatted).toContain("<header>{title}</header>");
    expect(tsxFormatted).toContain("<p>Total: {count}</p>");
    expect(formatCodeSnippet(tsxFormatted, "tsx")).toBe(tsxFormatted);

    // Syntax errors return null rather than corrupting JSX/TSX.
    expect(formatCodeSnippet("export function Broken() { return <div><span></div>; }", "jsx")).toBeNull();
    expect(formatCodeSnippet("export function Broken(: string) { return <div />; }", "tsx")).toBeNull();
  });

  test("formats XML and SVG cleanly and returns null on malformed markup", () => {
    const xmlInput =
      '<?xml version="1.0" encoding="UTF-8"?><catalog><!-- items --><book id="1"><title>Canopy</title><meta empty=""/><notes><![CDATA[a < b & c]]></notes></book></catalog>';
    const xmlFormatted = formatCodeSnippet(xmlInput, "xml");
    expect(xmlFormatted).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        "<catalog>",
        "  <!-- items -->",
        '  <book id="1">',
        "    <title>Canopy</title>",
        '    <meta empty=""/>',
        "    <notes>",
        "      <![CDATA[a < b & c]]>",
        "    </notes>",
        "  </book>",
        "</catalog>",
      ].join("\n"),
    );
    expect(formatCodeSnippet(xmlFormatted, "xml")).toBe(xmlFormatted);

    const svgInput =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g><circle cx="12" cy="12" r="8" /><text x="2" y="10">Hi</text></g></svg>';
    const svgFormatted = formatCodeSnippet(svgInput, "svg");
    expect(svgFormatted).toContain(
      '  <g>\n    <circle cx="12" cy="12" r="8" />\n    <text x="2" y="10">Hi</text>\n  </g>',
    );

    // Malformed XML/SVG returns null safely.
    expect(formatCodeSnippet("<root><child></root>", "xml")).toBeNull();
    expect(formatCodeSnippet("<root><unclosed>", "xml")).toBeNull();
    expect(formatCodeSnippet('<svg viewBox="0 0 10 10>', "svg")).toBeNull();
    expect(formatCodeSnippet("<!-- unclosed comment", "xml")).toBeNull();
    expect(formatCodeSnippet("plain text without tags", "xml")).toBeNull();
  });

  test("formats SQL queries and DDL cleanly and returns null on syntax errors", () => {
    const query =
      "select u.id, u.name, count(o.id) as orders from users u left join orders o on o.user_id = u.id where u.active = true and u.age between 18 and 65 group by u.id, u.name order by orders desc limit 10;";
    const formatted = formatCodeSnippet(query, "sql");
    expect(formatted).toBe(
      [
        "SELECT u.id,",
        "  u.name,",
        "  count(o.id) AS orders",
        "FROM users u",
        "LEFT JOIN orders o ON o.user_id = u.id",
        "WHERE u.active = TRUE",
        "  AND u.age BETWEEN 18 AND 65",
        "GROUP BY u.id, u.name",
        "ORDER BY orders DESC",
        "LIMIT 10;",
      ].join("\n"),
    );
    // Formatting is idempotent.
    expect(formatCodeSnippet(formatted, "sql")).toBe(formatted);

    // DDL formatting preserves precision types like DECIMAL(10, 2) inline while expanding columns.
    const ddl =
      "create table invoices (id integer primary key, total decimal(10, 2) not null, note text default 'n/a');";
    const formattedDdl = formatCodeSnippet(ddl, "sql");
    expect(formattedDdl).toContain("CREATE TABLE invoices (");
    expect(formattedDdl).toContain("  id integer PRIMARY KEY,");
    expect(formattedDdl).toContain("  total decimal(10, 2) NOT NULL,");
    expect(formattedDdl).toContain("  note text DEFAULT 'n/a'");

    // Unterminated strings/comments and unbalanced parentheses return null.
    expect(formatCodeSnippet("SELECT 'unterminated", "sql")).toBeNull();
    expect(formatCodeSnippet("SELECT /* unclosed", "sql")).toBeNull();
    expect(formatCodeSnippet("SELECT (1 + 2", "sql")).toBeNull();
    expect(formatCodeSnippet("SELECT 1 + 2)", "sql")).toBeNull();
  });
});

describe("createProjectZip and toZipFileName", () => {
  test("round-trips a single file via unzipSync", () => {
    const archive = createProjectZip([{ name: "main.py", content: 'print("Hello!")\n' }]);
    expect(archive).toBeInstanceOf(Uint8Array);
    const extracted = unzipSync(archive);
    expect(Object.keys(extracted)).toEqual(["main.py"]);
    expect(strFromU8(extracted["main.py"])).toBe('print("Hello!")\n');
  });

  test("round-trips multiple files, nested paths, empty files, UTF-8, emoji, and multiline content", () => {
    const files = [
      { name: "main.py", content: "from src.utils import greet\nprint(greet('世界 🚀'))\n" },
      { name: "src/utils.py", content: "def greet(name: str) -> str:\n    return f'Hello, {name}! ✨'\n" },
      { name: "notes/empty.txt", content: "" },
    ];
    const archive = createProjectZip(files);
    const extracted = unzipSync(archive);
    expect(Object.keys(extracted).sort()).toEqual(["main.py", "notes/empty.txt", "src/utils.py"]);
    for (const file of files) {
      expect(strFromU8(extracted[file.name])).toBe(file.content);
    }
  });

  test("throws ToolError zip-empty on empty file list", () => {
    expect(() => createProjectZip([])).toThrowError(expect.objectContaining({ name: "ToolError", code: "zip-empty" }));
  });

  test("throws ToolError file-name-invalid on traversal, leading slash, or unsafe filenames", () => {
    for (const badName of ["../etc/passwd", "/a.txt", "a/../b.py", "src/", "", "a\\b.py", "bad name.py"]) {
      expect(() => createProjectZip([{ name: badName, content: "x" }])).toThrowError(
        expect.objectContaining({ name: "ToolError", code: "file-name-invalid" }),
      );
    }
  });

  test("throws ToolError file-name-duplicate on case-insensitive duplicate filenames", () => {
    expect(() =>
      createProjectZip([
        { name: "Main.py", content: "a = 1" },
        { name: "main.py", content: "a = 2" },
      ]),
    ).toThrowError(expect.objectContaining({ name: "ToolError", code: "file-name-duplicate" }));
  });

  test("throws ToolError source-nul when file content contains a NUL byte", () => {
    expect(() => createProjectZip([{ name: "main.py", content: "ok\0bad" }])).toThrowError(
      expect.objectContaining({ name: "ToolError", code: "source-nul" }),
    );
  });

  test("sanitizes slugs into safe zip filenames", () => {
    expect(toZipFileName("python-compiler")).toBe("python-compiler-project.zip");
    expect(toZipFileName("HTML Compiler!")).toBe("html-compiler-project.zip");
    expect(toZipFileName("../../../etc/passwd")).toBe("etc-passwd-project.zip");
    expect(toZipFileName("my_app.zip")).toBe("my-app-project.zip");
    expect(toZipFileName("")).toBe("project.zip");
    expect(toZipFileName("///---!!!")).toBe("project.zip");
    expect(toZipFileName("project")).toBe("project.zip");
  });
});

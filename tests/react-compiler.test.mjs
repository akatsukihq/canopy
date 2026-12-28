import { describe, expect, test } from "vitest";
import ts from "typescript-browser";
import {
  buildReactFileTree,
  CURATED_REACT_PACKAGES,
  parsePackageJsonDependencies,
  parseReactProject,
  REACT_CORE_VERSION,
  REACT_STARTER,
  removePackageJsonDependency,
  resolvePackageSpecifier,
  stringifyReactProject,
  upsertPackageJsonDependency,
  validateReactFileName,
  validateReactFolderName,
} from "../tools/react-compiler/files.ts";
import { compileReactProject, formatDiagnosticsSummary } from "../tools/react-compiler/transpile.ts";
import { TAILWIND_BROWSER_CDN } from "../lib/code-execution/webPreview.ts";

function extractImportMap(html) {
  const match = html.match(/<script type="importmap">\s*([\s\S]*?)\s*<\/script>/);
  expect(match).not.toBeNull();
  return JSON.parse(match[1]).imports;
}

function decodeModuleDataUrl(url) {
  expect(url.startsWith("data:text/javascript;base64,")).toBe(true);
  const b64 = url.slice("data:text/javascript;base64,".length);
  return Buffer.from(b64, "base64").toString("utf8");
}

describe("react-compiler project serialization & validation", () => {
  test("round-trips ReactProject JSON and accepts raw JSX/TSX paste into App.tsx", () => {
    const serialized = stringifyReactProject(REACT_STARTER);
    expect(parseReactProject(serialized)).toEqual(REACT_STARTER);

    const rawSnippet = "export default function App() { return <h1>Hi</h1>; }";
    const parsedRaw = parseReactProject(rawSnippet);
    expect(parsedRaw.tailwind).toBe(true);
    expect(parsedRaw.files[0]).toEqual({ name: "App.tsx", content: rawSnippet });
    expect(parsedRaw.files[1]).toEqual({ name: "styles.css", content: "" });

    const parsedEmpty = parseReactProject("   ");
    expect(parsedEmpty.files[0].name).toBe("App.tsx");
    expect(parsedEmpty.files[0].content).toBe("");
  });

  test("validates new file names and defaults extensionless names to .tsx", () => {
    expect(validateReactFileName("Counter", ["App.tsx"])).toEqual({ ok: true, name: "Counter.tsx" });
    expect(validateReactFileName("./components/Badge.jsx", ["App.tsx"])).toEqual({
      ok: true,
      name: "components/Badge.jsx",
    });
    expect(validateReactFileName("theme.css", ["App.tsx"])).toEqual({ ok: true, name: "theme.css" });
    expect(validateReactFileName("data.json", ["App.tsx"])).toEqual({ ok: true, name: "data.json" });

    expect(validateReactFileName("", ["App.tsx"]).ok).toBe(false);
    expect(validateReactFileName("app.tsx", ["App.tsx"]).ok).toBe(false);
    expect(validateReactFileName("../escape.tsx", ["App.tsx"]).ok).toBe(false);
    expect(validateReactFileName("bad.py", ["App.tsx"]).ok).toBe(false);
  });

  test("validates folders and builds a sorted nested file tree including empty folders", () => {
    expect(validateReactFolderName("components", [], ["App.tsx"])).toEqual({ ok: true, path: "components" });
    expect(validateReactFolderName("components/ui/", [], ["App.tsx"])).toEqual({ ok: true, path: "components/ui" });
    expect(validateReactFolderName("components", ["components"], ["App.tsx"]).ok).toBe(false);
    expect(validateReactFolderName("../bad", [], ["App.tsx"]).ok).toBe(false);

    const tree = buildReactFileTree(
      [
        { name: "styles.css", content: "" },
        { name: "components/Button.tsx", content: "" },
        { name: "App.tsx", content: "" },
      ],
      ["hooks"],
    );
    expect(tree.map((n) => `${n.kind}:${n.name}`)).toEqual([
      "folder:components",
      "folder:hooks",
      "file:App.tsx",
      "file:styles.css",
    ]);
    const comp = tree[0];
    expect(comp.kind).toBe("folder");
    if (comp.kind === "folder") {
      expect(comp.children.map((n) => n.path)).toEqual(["components/Button.tsx"]);
    }
  });
});

describe("react-compiler CDN package resolution", () => {
  test("resolves React core, curated packages, subpaths, arbitrary packages, and CSS packages", () => {
    expect(resolvePackageSpecifier("react")).toEqual({
      kind: "core",
      specifier: "react",
      url: `https://esm.sh/react@${REACT_CORE_VERSION}`,
    });

    const lucide = resolvePackageSpecifier("lucide-react");
    expect(lucide.kind).toBe("cdn-js");
    if (lucide.kind === "cdn-js") {
      expect(lucide.url).toContain("external=react,react-dom");
      expect(lucide.url).not.toContain("react/jsx-runtime");
    }

    const motion = resolvePackageSpecifier("motion/react");
    expect(motion.kind).toBe("cdn-js");
    if (motion.kind === "cdn-js") {
      expect(motion.url).toContain("motion@");
      expect(motion.url).toContain("external=react,react-dom");
    }

    const dateFnsSubpath = resolvePackageSpecifier("date-fns/locale");
    expect(dateFnsSubpath.kind).toBe("cdn-js");
    if (dateFnsSubpath.kind === "cdn-js") {
      expect(dateFnsSubpath.url).toMatch(/^https:\/\/esm\.sh\/date-fns@4\.\d+\.\d+\/locale$/);
    }

    const arbitrary = resolvePackageSpecifier("@tanstack/react-table");
    expect(arbitrary).toEqual({
      kind: "cdn-js",
      specifier: "@tanstack/react-table",
      url: "https://esm.sh/@tanstack/react-table?external=react,react-dom",
    });

    // Respects versions declared in package.json dependencies.
    expect(resolvePackageSpecifier("dayjs", { dayjs: "^1.11.13" })).toEqual({
      kind: "cdn-js",
      specifier: "dayjs",
      url: "https://esm.sh/dayjs@1.11.13?external=react,react-dom",
    });
    expect(resolvePackageSpecifier("dayjs/plugin/utc", { dayjs: "~1.11.13" })).toEqual({
      kind: "cdn-js",
      specifier: "dayjs/plugin/utc",
      url: "https://esm.sh/dayjs@1.11.13/plugin/utc?external=react,react-dom",
    });

    const updated = upsertPackageJsonDependency(REACT_STARTER, "dayjs", "1.11.13");
    expect(parsePackageJsonDependencies(updated.files).dayjs).toBe("1.11.13");
    const removed = removePackageJsonDependency(updated, "dayjs");
    expect(parsePackageJsonDependencies(removed.files).dayjs).toBeUndefined();

    const cssPkg = resolvePackageSpecifier("react-day-picker/style.css");
    expect(cssPkg).toEqual({
      kind: "cdn-css",
      specifier: "react-day-picker/style.css",
      url: "https://esm.sh/react-day-picker/style.css",
    });

    expect(resolvePackageSpecifier("javascript:alert(1)").kind).toBe("invalid");
    expect(resolvePackageSpecifier("pkg/../evil").kind).toBe("invalid");

    // Ensure every React-peer curated package enforces external React.
    for (const pkg of CURATED_REACT_PACKAGES) {
      if (pkg.peerReact) {
        expect(pkg.url).toContain("external=react,react-dom");
      }
    }
  });
});

describe("react-compiler transpilation & HTML document generation", () => {
  test("compiles starter project with Tailwind, pinned React 19, lucide-react, ErrorBoundary, and console bridge", () => {
    const result = compileReactProject(REACT_STARTER);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.externalPackages).toEqual(["lucide-react"]);
    expect(result.html).toContain(TAILWIND_BROWSER_CDN);
    expect(result.html).toContain("canopyConsoleClear");
    expect(result.html).toContain("CanopyErrorBoundary");

    const imports = extractImportMap(result.html);
    expect(imports.react).toBe(`https://esm.sh/react@${REACT_CORE_VERSION}`);
    expect(imports["react/jsx-runtime"]).toBe(`https://esm.sh/react@${REACT_CORE_VERSION}/jsx-runtime`);
    expect(imports["react-dom/client"]).toBe(`https://esm.sh/react-dom@${REACT_CORE_VERSION}/client`);
    expect(imports["lucide-react"]).toContain("external=react,react-dom");
    expect(imports["@app/App.tsx"]).toBeDefined();

    const appJs = decodeModuleDataUrl(imports["@app/App.tsx"]);
    expect(appJs).toContain('from "react/jsx-runtime"');
    expect(appJs).toContain("useState");

    // Verify the generated bootstrap <script type="module"> parses with zero syntax errors.
    const moduleScriptMatch = result.html.match(/<script type="module">([\s\S]*?)<\/script>/);
    expect(moduleScriptMatch).not.toBeNull();
    const bootstrapCheck = ts.transpileModule(moduleScriptMatch[1], {
      reportDiagnostics: true,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    expect(bootstrapCheck.diagnostics ?? []).toEqual([]);
  });

  test("handles multi-file relative imports, JSON, CSS imports, type-only imports, and arbitrary npm packages", () => {
    const result = compileReactProject({
      tailwind: false,
      files: [
        {
          name: "App.tsx",
          content: `
import type { FakeOnlyType } from "types-only-pkg";
import "./styles.css";
import "react-day-picker/style.css";
import { Badge } from "./components/Badge";
import data from "./data.json";
import dayjs from "dayjs";

export default function App() {
  const _t: FakeOnlyType | null = null;
  return <Badge label={data.title + " " + dayjs().format("YYYY") + String(_t ?? "")} />;
}
`,
        },
        {
          name: "components/Badge.tsx",
          content: `export function Badge({ label }: { label: string }) { return <span>{label}</span>; }`,
        },
        {
          name: "data.json",
          content: `{"title":"Hello"}`,
        },
        {
          name: "styles.css",
          content: `.badge { color: blue; } /* </style><script>alert(1)</script> */`,
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.html).not.toContain(TAILWIND_BROWSER_CDN);
    expect(result.html).toContain('<link rel="stylesheet" href="https://esm.sh/react-day-picker/style.css">');
    expect(result.html).toContain("<\\/style>");
    expect(result.externalPackages).toEqual(["dayjs"]);

    const imports = extractImportMap(result.html);
    expect(imports["types-only-pkg"]).toBeUndefined();
    expect(imports.dayjs).toBe("https://esm.sh/dayjs?external=react,react-dom");
    expect(imports["@app/components/Badge.tsx"]).toBeDefined();
    expect(imports["@app/data.json"]).toBeDefined();

    const appJs = decodeModuleDataUrl(imports["@app/App.tsx"]);
    expect(appJs).toContain('from "@app/components/Badge.tsx"');
    expect(appJs).toContain('from "@app/data.json"');
    expect(appJs).not.toContain("./styles.css");
    expect(appJs).not.toContain("react-day-picker/style.css");

    const jsonJs = decodeModuleDataUrl(imports["@app/data.json"]);
    expect(jsonJs).toContain('export default {"title":"Hello"};');
  });

  test("reports syntax errors and missing local files with file, line, and column", () => {
    const missingLocal = compileReactProject({
      tailwind: true,
      files: [
        {
          name: "App.tsx",
          content: `import { Nope } from "./Missing";\nexport default function App() { return <Nope />; }\n`,
        },
      ],
    });
    expect(missingLocal.ok).toBe(false);
    if (!missingLocal.ok) {
      expect(missingLocal.diagnostics[0].file).toBe("App.tsx");
      expect(missingLocal.diagnostics[0].line).toBe(1);
      expect(missingLocal.diagnostics[0].message).toContain("./Missing");
      expect(formatDiagnosticsSummary(missingLocal.diagnostics)).toContain("App.tsx:1:");
    }

    const syntaxErr = compileReactProject({
      tailwind: true,
      files: [
        {
          name: "App.tsx",
          content: `export default function App() {\n  return <div><span>unclosed</div>;\n}\n`,
        },
      ],
    });
    expect(syntaxErr.ok).toBe(false);
    if (!syntaxErr.ok) {
      expect(syntaxErr.diagnostics[0].file).toBe("App.tsx");
      expect(syntaxErr.diagnostics[0].line).toBe(2);
    }
  });
});

import ts from "typescript-browser";
import { CONSOLE_BRIDGE } from "../../lib/code-execution/webPreview.ts";
import {
  findEntryFile,
  isJsonFile,
  isScriptFile,
  isStyleFile,
  parsePackageJsonDependencies,
  REACT_CORE_IMPORT_MAP,
  resolvePackageSpecifier,
  TAILWIND_BROWSER_CDN,
  type ReactProject,
  type ReactProjectFile,
} from "./files.ts";

export type ReactCompileDiagnostic = {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly message: string;
};

export type ReactCompileResult =
  | {
      readonly ok: true;
      readonly html: string;
      readonly externalPackages: readonly string[];
    }
  | {
      readonly ok: false;
      readonly diagnostics: readonly ReactCompileDiagnostic[];
    };

const RESOLVE_EXTENSIONS = ["", ".tsx", ".ts", ".jsx", ".js", ".json", ".css"] as const;

function normalizePosixPath(baseDir: string, relativePath: string): string | null {
  const parts = (baseDir ? `${baseDir}/${relativePath}` : relativePath).split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join("/");
}

function directoryOf(filePath: string): string {
  const index = filePath.lastIndexOf("/");
  return index === -1 ? "" : filePath.slice(0, index);
}

function resolveLocalFile(
  fromFile: string,
  specifier: string,
  filesByLowerPath: ReadonlyMap<string, ReactProjectFile>,
): ReactProjectFile | null {
  const normalized = normalizePosixPath(directoryOf(fromFile), specifier);
  if (!normalized) return null;

  for (const ext of RESOLVE_EXTENSIONS) {
    const direct = filesByLowerPath.get(`${normalized}${ext}`.toLowerCase());
    if (direct) return direct;
  }

  for (const ext of [".tsx", ".ts", ".jsx", ".js"]) {
    const indexFile = filesByLowerPath.get(`${normalized}/index${ext}`.toLowerCase());
    if (indexFile) return indexFile;
  }

  return null;
}

function lineAndColumnAt(sourceFile: ts.SourceFile, pos: number): { readonly line: number; readonly column: number } {
  const safePos = Math.max(0, Math.min(pos, sourceFile.text.length));
  const loc = sourceFile.getLineAndCharacterOfPosition(safePos);
  return { line: loc.line + 1, column: loc.character + 1 };
}

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function toModuleDataUrl(code: string, sourceName: string): string {
  const withSourceUrl = `${code}\n//# sourceURL=${sourceName}\n`;
  return `data:text/javascript;base64,${encodeUtf8Base64(withSourceUrl)}`;
}

function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeScriptTag(code: string): string {
  return code.replace(/<\/script/gi, "<\\/script");
}

function escapeStyleTag(css: string): string {
  return css.replace(/<\/style/gi, "<\\/style");
}

function isRemoteUrl(specifier: string): boolean {
  return /^https?:\/\//i.test(specifier) || specifier.startsWith("data:") || specifier.startsWith("blob:");
}

function isRelativeImport(specifier: string): boolean {
  return specifier.startsWith("./") || specifier.startsWith("../");
}

function moduleKeyForFile(name: string): string {
  return `@app/${name}`;
}

/**
 * Transpiles a multi-file React (JSX/TSX/JS/TS/JSON/CSS) project into a self-contained
 * preview HTML document with an import map, CDN package links, console bridge, and ErrorBoundary.
 */
export function compileReactProject(project: ReactProject): ReactCompileResult {
  const entry = findEntryFile(project.files);
  if (!entry || !entry.content.trim()) {
    return {
      ok: false,
      diagnostics: [
        {
          file: entry?.name ?? "App.tsx",
          line: 1,
          column: 1,
          message: "Write a React component in App.tsx and press Run.",
        },
      ],
    };
  }

  const filesByLowerPath = new Map<string, ReactProjectFile>();
  for (const file of project.files) {
    filesByLowerPath.set(file.name.toLowerCase(), file);
  }

  const diagnostics: ReactCompileDiagnostic[] = [];
  const declaredDeps = parsePackageJsonDependencies(project.files);
  const importMap: Record<string, string> = { ...REACT_CORE_IMPORT_MAP };
  const externalPackages = new Set<string>();
  const externalStylesheets = new Set<string>();

  for (const file of project.files) {
    if (isStyleFile(file.name)) continue;

    if (isJsonFile(file.name)) {
      try {
        const parsed: unknown = JSON.parse(file.content);
        importMap[moduleKeyForFile(file.name)] = toModuleDataUrl(
          `export default ${JSON.stringify(parsed)};\n`,
          file.name,
        );
      } catch (error) {
        diagnostics.push({
          file: file.name,
          line: 1,
          column: 1,
          message: error instanceof Error ? `Invalid JSON: ${error.message}` : "Invalid JSON file.",
        });
      }
      continue;
    }

    if (!isScriptFile(file.name)) continue;

    const rewriteSpecifier = (
      specifier: string,
      sourceFile: ts.SourceFile,
      node: ts.Node,
    ):
      | { readonly action: "keep" }
      | { readonly action: "strip" }
      | { readonly action: "replace"; readonly value: string } => {
      if (isRemoteUrl(specifier)) {
        return { action: "keep" };
      }

      if (isRelativeImport(specifier)) {
        const target = resolveLocalFile(file.name, specifier, filesByLowerPath);
        if (!target) {
          const loc = lineAndColumnAt(sourceFile, node.getStart(sourceFile));
          diagnostics.push({
            file: file.name,
            line: loc.line,
            column: loc.column,
            message: `Cannot find local file "${specifier}".`,
          });
          return { action: "keep" };
        }
        if (isStyleFile(target.name)) {
          return { action: "strip" };
        }
        return { action: "replace", value: moduleKeyForFile(target.name) };
      }

      const resolved = resolvePackageSpecifier(specifier, declaredDeps);
      if (resolved.kind === "invalid") {
        const loc = lineAndColumnAt(sourceFile, node.getStart(sourceFile));
        diagnostics.push({
          file: file.name,
          line: loc.line,
          column: loc.column,
          message: resolved.reason,
        });
        return { action: "keep" };
      }

      if (resolved.kind === "cdn-css") {
        externalStylesheets.add(resolved.url);
        return { action: "strip" };
      }

      importMap[resolved.specifier] = resolved.url;
      if (resolved.kind === "cdn-js") {
        externalPackages.add(resolved.specifier);
      }
      return { action: "keep" };
    };

    const importRewriteTransformer: ts.TransformerFactory<ts.SourceFile> = (context) => {
      const { factory } = context;
      return (sourceFile) => {
        const visit: ts.Visitor = (node) => {
          if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
            if (node.importClause?.isTypeOnly) return node;
            const decision = rewriteSpecifier(node.moduleSpecifier.text, sourceFile, node.moduleSpecifier);
            if (decision.action === "strip") {
              return factory.createEmptyStatement();
            }
            if (decision.action === "replace") {
              return factory.updateImportDeclaration(
                node,
                node.modifiers,
                node.importClause,
                factory.createStringLiteral(decision.value),
                node.attributes,
              );
            }
            return node;
          }

          if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
            if (node.isTypeOnly) return node;
            const decision = rewriteSpecifier(node.moduleSpecifier.text, sourceFile, node.moduleSpecifier);
            if (decision.action === "strip") {
              return factory.createEmptyStatement();
            }
            if (decision.action === "replace") {
              return factory.updateExportDeclaration(
                node,
                node.modifiers,
                node.isTypeOnly,
                node.exportClause,
                factory.createStringLiteral(decision.value),
                node.attributes,
              );
            }
            return node;
          }

          if (
            ts.isCallExpression(node) &&
            node.expression.kind === ts.SyntaxKind.ImportKeyword &&
            node.arguments.length === 1 &&
            ts.isStringLiteral(node.arguments[0])
          ) {
            const arg = node.arguments[0];
            const decision = rewriteSpecifier(arg.text, sourceFile, arg);
            if (decision.action === "replace") {
              return factory.updateCallExpression(node, node.expression, node.typeArguments, [
                factory.createStringLiteral(decision.value),
              ]);
            }
          }

          return ts.visitEachChild(node, visit, context);
        };

        return ts.visitNode(sourceFile, visit) as ts.SourceFile;
      };
    };

    const transpiled = ts.transpileModule(file.content, {
      fileName: file.name,
      reportDiagnostics: true,
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        allowJs: true,
        esModuleInterop: true,
        isolatedModules: true,
      },
      transformers: {
        before: [importRewriteTransformer],
      },
    });

    for (const diagnostic of transpiled.diagnostics ?? []) {
      if (diagnostic.category !== ts.DiagnosticCategory.Error) continue;
      const sourceFile = diagnostic.file;
      const loc =
        sourceFile && typeof diagnostic.start === "number"
          ? lineAndColumnAt(sourceFile, diagnostic.start)
          : { line: 1, column: 1 };
      diagnostics.push({
        file: file.name,
        line: loc.line,
        column: loc.column,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      });
    }

    importMap[moduleKeyForFile(file.name)] = toModuleDataUrl(transpiled.outputText, file.name);
  }

  if (diagnostics.length > 0) {
    return { ok: false, diagnostics };
  }

  const projectCss = project.files
    .filter((file) => isStyleFile(file.name) && file.content.trim().length > 0)
    .map((file) => `/* ${file.name} */\n${file.content}`)
    .join("\n\n");

  const html = buildReactPreviewHtml({
    entryModuleKey: moduleKeyForFile(entry.name),
    entryFileName: entry.name,
    importMap,
    projectCss,
    externalStylesheets: [...externalStylesheets],
    tailwind: project.tailwind,
  });

  return {
    ok: true,
    html,
    externalPackages: [...externalPackages].sort(),
  };
}

function buildReactPreviewHtml(params: {
  readonly entryModuleKey: string;
  readonly entryFileName: string;
  readonly importMap: Readonly<Record<string, string>>;
  readonly projectCss: string;
  readonly externalStylesheets: readonly string[];
  readonly tailwind: boolean;
}): string {
  const importMapJson = escapeScriptTag(JSON.stringify({ imports: params.importMap }, null, 2));
  const stylesheetLinks = params.externalStylesheets
    .map((url) => `<link rel="stylesheet" href="${escapeHtmlAttribute(url)}">`)
    .join("\n");
  const tailwindTag = params.tailwind ? `<script src="${TAILWIND_BROWSER_CDN}"></script>` : "";
  const styleBlock = params.projectCss ? `<style>\n${escapeStyleTag(params.projectCss)}\n</style>` : "";

  const bootstrapScript = escapeScriptTag(`
import React from "react";
import { createRoot } from "react-dom/client";

const rootElement = document.getElementById("root");

function renderPreviewError(title, message, detail) {
  if (!rootElement) return;
  rootElement.innerHTML = "";
  const wrap = document.createElement("div");
  wrap.style.cssText =
    "min-height:100vh;padding:24px;background:#fff7f7;color:#111827;font-family:system-ui,-apple-system,sans-serif;box-sizing:border-box;";
  const card = document.createElement("div");
  card.style.cssText =
    "max-width:640px;margin:0 auto;border:1px solid #fecaca;border-radius:12px;background:#ffffff;padding:18px 20px;box-shadow:0 1px 2px rgba(0,0,0,0.04);";
  const heading = document.createElement("div");
  heading.textContent = title;
  heading.style.cssText = "font-size:14px;font-weight:600;color:#b91c1c;margin-bottom:6px;";
  const body = document.createElement("pre");
  body.textContent = detail ? message + "\\n\\n" + detail : message;
  body.style.cssText =
    "margin:0;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.55;color:#7f1d1d;";
  card.appendChild(heading);
  card.appendChild(body);
  wrap.appendChild(card);
  rootElement.appendChild(wrap);
}

class CanopyErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, componentStack: "" };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(_error, info) {
    const stack = info && typeof info.componentStack === "string" ? info.componentStack.trim() : "";
    this.setState({ componentStack: stack });
  }
  render() {
    if (this.state.error) {
      const err = this.state.error;
      const msg = err instanceof Error ? err.name + ": " + err.message : String(err);
      return React.createElement(
        "div",
        {
          style: {
            minHeight: "100vh",
            padding: "24px",
            background: "#fff7f7",
            fontFamily: "system-ui, -apple-system, sans-serif",
            boxSizing: "border-box",
          },
        },
        React.createElement(
          "div",
          {
            style: {
              maxWidth: "640px",
              margin: "0 auto",
              border: "1px solid #fecaca",
              borderRadius: "12px",
              background: "#ffffff",
              padding: "18px 20px",
            },
          },
          React.createElement(
            "div",
            { style: { fontSize: "14px", fontWeight: 600, color: "#b91c1c", marginBottom: "6px" } },
            "Runtime error in component",
          ),
          React.createElement(
            "pre",
            {
              style: {
                margin: 0,
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                fontSize: "12px",
                lineHeight: 1.55,
                color: "#7f1d1d",
              },
            },
            this.state.componentStack ? msg + "\\n\\n" + this.state.componentStack : msg,
          ),
        ),
      );
    }
    return this.props.children;
  }
}

async function mount() {
  try {
    const mod = await import(${JSON.stringify(params.entryModuleKey)});
    const App = mod && mod.default;
    const isComponent =
      typeof App === "function" ||
      (App !== null && typeof App === "object" && "$$typeof" in App);

    if (isComponent) {
      const root = createRoot(rootElement);
      root.render(React.createElement(CanopyErrorBoundary, null, React.createElement(App)));
      return;
    }

    if (rootElement && rootElement.childNodes.length === 0) {
      renderPreviewError(
        "No default export found in " + ${JSON.stringify(params.entryFileName)},
        "Export a React component as the default export:\\n\\nexport default function App() {\\n  return <h1>Hello</h1>;\\n}",
        "",
      );
    }
  } catch (error) {
    const rawMsg = error instanceof Error ? error.name + ": " + error.message : String(error);
    const msg = rawMsg.replace(new RegExp("data:text/javascript;base64,[A-Za-z0-9+/=]+", "g"), ${JSON.stringify(params.entryFileName)});
    console.error(msg);
    const hint = /Failed to fetch|Failed to resolve|dynamically imported module/i.test(msg)
      ? "Check that every imported package name exists and is browser-compatible."
      : "";
    renderPreviewError("Failed to load React app", msg, hint);
  }
}

mount();
`);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>${CONSOLE_BRIDGE}</script>
${tailwindTag}
${stylesheetLinks}
${styleBlock}
<script type="importmap">
${importMapJson}
</script>
</head>
<body>
<div id="root"></div>
<script type="module">
${bootstrapScript}
</script>
</body>
</html>
`;
}

export function formatDiagnosticsSummary(diagnostics: readonly ReactCompileDiagnostic[]): string {
  return diagnostics
    .slice(0, 6)
    .map((item) => `${item.file}:${item.line}:${item.column} — ${item.message}`)
    .join("\n");
}

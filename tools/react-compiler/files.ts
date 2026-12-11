/** A single file inside a React Compiler project. */
export type ReactProjectFile = {
  readonly name: string;
  readonly content: string;
};

/** Multi-file React workspace state serialized as one JSON text through the tool framework. */
export type ReactProject = {
  readonly files: readonly ReactProjectFile[];
  readonly folders?: readonly string[];
  readonly tailwind: boolean;
};

export type ReactEditorLanguage = "tsx" | "jsx" | "typescript" | "javascript" | "css" | "json";

export const REACT_ENTRY_FILE = "App.tsx";
export const REACT_STYLE_FILE = "styles.css";
export const REACT_PACKAGE_JSON_FILE = "package.json";
export const MAX_REACT_FILES = 20;
export const MAX_REACT_FILE_BYTES = 128 * 1024;
export const MAX_REACT_TOTAL_BYTES = 256 * 1024;

export const REACT_SUPPORTED_EXTENSIONS = [".tsx", ".jsx", ".ts", ".js", ".css", ".json"] as const;

export const REACT_CORE_VERSION = "19.2.7";
export const TAILWIND_BROWSER_CDN = "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4";

export const CORE_REACT_PACKAGES = [
  {
    name: "react",
    version: REACT_CORE_VERSION,
    description: "React UI runtime",
    sampleImport: 'import { useState, useEffect } from "react";',
  },
  {
    name: "react-dom",
    version: REACT_CORE_VERSION,
    description: "React DOM renderer",
    sampleImport: 'import { createRoot } from "react-dom/client";',
  },
  {
    name: "tailwindcss",
    version: "4",
    description: "Utility-first CSS",
    sampleImport: null,
  },
] as const;

export type CuratedReactPackage = {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly sampleImport: string;
  /** Exact import-map entries to register when this package (or a subpath) is imported. */
  readonly url: string;
  /** Whether this package depends on React and must share the singleton React 19 instance. */
  readonly peerReact?: boolean;
};

/** Pinned, React 19–compatible CDN libraries pre-configured for instant imports. */
export const CURATED_REACT_PACKAGES: readonly CuratedReactPackage[] = [
  {
    name: "lucide-react",
    version: "1.90.0",
    description: "Crisp SVG icons",
    sampleImport: 'import { Sparkles, Plus, RotateCcw } from "lucide-react";',
    url: "https://esm.sh/lucide-react@1.90.0?external=react,react-dom",
    peerReact: true,
  },
  {
    name: "motion/react",
    version: "12.43.0",
    description: "Animations & spring transitions",
    sampleImport: 'import { motion } from "motion/react";',
    url: "https://esm.sh/motion@12.43.0/react?external=react,react-dom",
    peerReact: true,
  },
  {
    name: "framer-motion",
    version: "12.43.0",
    description: "Animations (Framer Motion API)",
    sampleImport: 'import { motion } from "framer-motion";',
    url: "https://esm.sh/framer-motion@12.43.0?external=react,react-dom",
    peerReact: true,
  },
  {
    name: "clsx",
    version: "2.1.1",
    description: "Conditional className helper",
    sampleImport: 'import clsx from "clsx";',
    url: "https://esm.sh/clsx@2.1.1",
  },
  {
    name: "tailwind-merge",
    version: "3.7.3",
    description: "Merge Tailwind classes cleanly",
    sampleImport: 'import { twMerge } from "tailwind-merge";',
    url: "https://esm.sh/tailwind-merge@3.7.3",
  },
  {
    name: "zustand",
    version: "5.1.0",
    description: "Lightweight global state store",
    sampleImport: 'import { create } from "zustand";',
    url: "https://esm.sh/zustand@5.1.0?external=react,react-dom",
    peerReact: true,
  },
  {
    name: "recharts",
    version: "3.11.3",
    description: "Composable React charts",
    sampleImport: 'import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip } from "recharts";',
    url: "https://esm.sh/recharts@3.11.3?external=react,react-dom",
    peerReact: true,
  },
  {
    name: "zod",
    version: "4.6.7",
    description: "Schema validation",
    sampleImport: 'import { z } from "zod";',
    url: "https://esm.sh/zod@4.6.7",
  },
  {
    name: "axios",
    version: "1.22.0",
    description: "Promise HTTP client",
    sampleImport: 'import axios from "axios";',
    url: "https://esm.sh/axios@1.22.0",
  },
  {
    name: "date-fns",
    version: "4.4.0",
    description: "Date formatting & utilities",
    sampleImport: 'import { format } from "date-fns";',
    url: "https://esm.sh/date-fns@4.4.0",
  },
  {
    name: "canvas-confetti",
    version: "1.9.4",
    description: "Celebration confetti effects",
    sampleImport: 'import confetti from "canvas-confetti";',
    url: "https://esm.sh/canvas-confetti@1.9.4",
  },
] as const;

export const REACT_CORE_IMPORT_MAP: Readonly<Record<string, string>> = {
  react: `https://esm.sh/react@${REACT_CORE_VERSION}`,
  "react/jsx-runtime": `https://esm.sh/react@${REACT_CORE_VERSION}/jsx-runtime`,
  "react/jsx-dev-runtime": `https://esm.sh/react@${REACT_CORE_VERSION}/jsx-dev-runtime`,
  "react-dom": `https://esm.sh/react-dom@${REACT_CORE_VERSION}`,
  "react-dom/client": `https://esm.sh/react-dom@${REACT_CORE_VERSION}/client`,
};

export const REACT_STARTER: ReactProject = {
  tailwind: true,
  files: [
    {
      name: REACT_ENTRY_FILE,
      content: `import { useState } from "react";
import { Plus, RotateCcw, Sparkles } from "lucide-react";

export default function App() {
  const [count, setCount] = useState(0);

  const increment = () => {
    const next = count + 1;
    setCount(next);
    console.log("Count updated:", next);
  };

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm text-center space-y-5">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">
          <Sparkles className="size-3.5" />
          React 19 + Tailwind
        </div>

        <div className="space-y-1">
          <h1 className="text-xl font-semibold text-slate-900">Hello, React!</h1>
          <p className="text-sm text-slate-500">Edit App.tsx and see changes live.</p>
        </div>

        <div className="text-4xl font-bold tabular-nums text-slate-900">{count}</div>

        <div className="flex items-center justify-center gap-2">
          <button
            onClick={increment}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 active:scale-[0.98] transition"
          >
            <Plus className="size-4" />
            Increment
          </button>
          <button
            onClick={() => setCount(0)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition"
          >
            <RotateCcw className="size-3.5" />
            Reset
          </button>
        </div>
      </div>
    </main>
  );
}
`,
    },
    {
      name: REACT_STYLE_FILE,
      content: `/* Custom styles (works alongside Tailwind CSS) */
body {
  margin: 0;
  font-family: system-ui, -apple-system, sans-serif;
}
`,
    },
    {
      name: REACT_PACKAGE_JSON_FILE,
      content: `${JSON.stringify(
        {
          name: "react-playground",
          private: true,
          dependencies: {
            react: REACT_CORE_VERSION,
            "react-dom": REACT_CORE_VERSION,
            "lucide-react": "1.90.0",
            tailwindcss: "4",
          },
        },
        null,
        2,
      )}\n`,
    },
  ],
};

export function languageForReactFile(name: string): ReactEditorLanguage {
  const lower = name.toLowerCase();
  if (lower.endsWith(".tsx")) return "tsx";
  if (lower.endsWith(".jsx")) return "jsx";
  if (lower.endsWith(".ts")) return "typescript";
  if (lower.endsWith(".js")) return "javascript";
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".json")) return "json";
  return "tsx";
}

export function isStyleFile(name: string): boolean {
  return name.toLowerCase().endsWith(".css");
}

export function isJsonFile(name: string): boolean {
  return name.toLowerCase().endsWith(".json");
}

export function isScriptFile(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".tsx") || lower.endsWith(".jsx") || lower.endsWith(".ts") || lower.endsWith(".js");
}

/** Finds the entry script file (`App.tsx` / `App.jsx` / first script file). */
export function findEntryFile(files: readonly ReactProjectFile[]): ReactProjectFile | null {
  const exact = files.find((file) => /^(?:App|index)\.(?:tsx|jsx|ts|js)$/i.test(file.name));
  if (exact) return exact;
  return files.find((file) => isScriptFile(file.name)) ?? null;
}

/**
 * Validates a new file name for the React workspace.
 * Returns normalized path on success or a plain-language error message.
 */
export function validateReactFileName(
  rawName: string,
  existingNames: readonly string[],
): { readonly ok: true; readonly name: string } | { readonly ok: false; readonly error: string } {
  const trimmed = rawName.trim().replace(/^\.\/+/, "");
  if (!trimmed) {
    return { ok: false, error: "Enter a file name such as Counter.tsx or theme.css." };
  }
  if (trimmed.length > 64) {
    return { ok: false, error: "File name must be 64 characters or fewer." };
  }
  if (trimmed.startsWith("/") || trimmed.includes("\\") || trimmed.includes("..")) {
    return { ok: false, error: "Use a relative file name without leading slashes or '..'." };
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(trimmed) || trimmed.includes("//") || trimmed.endsWith("/")) {
    return { ok: false, error: "Use letters, numbers, dots, hyphens, underscores, or '/' for folders." };
  }

  const normalized = /\.[A-Za-z0-9]+$/.test(trimmed) ? trimmed : `${trimmed}.tsx`;
  const lower = normalized.toLowerCase();
  if (!REACT_SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return {
      ok: false,
      error: `Supported extensions: ${REACT_SUPPORTED_EXTENSIONS.join(", ")}.`,
    };
  }

  if (existingNames.some((existing) => existing.toLowerCase() === lower)) {
    return { ok: false, error: `${normalized} already exists.` };
  }

  return { ok: true, name: normalized };
}

/** Validates a new folder path (e.g. `components` or `components/ui`). */
export function validateReactFolderName(
  rawName: string,
  existingFolders: readonly string[],
  existingFiles: readonly string[],
): { readonly ok: true; readonly path: string } | { readonly ok: false; readonly error: string } {
  const trimmed = rawName
    .trim()
    .replace(/^\.\/+/, "")
    .replace(/\/+$/, "");
  if (!trimmed) {
    return { ok: false, error: "Enter a folder name such as components or utils." };
  }
  if (trimmed.length > 64) {
    return { ok: false, error: "Folder name must be 64 characters or fewer." };
  }
  if (trimmed.startsWith("/") || trimmed.includes("\\") || trimmed.includes("..")) {
    return { ok: false, error: "Use a relative folder name without leading slashes or '..'." };
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(trimmed) || trimmed.includes("//")) {
    return { ok: false, error: "Use letters, numbers, dots, hyphens, underscores, or '/'." };
  }
  const lower = trimmed.toLowerCase();
  if (existingFolders.some((folder) => folder.toLowerCase() === lower)) {
    return { ok: false, error: `Folder "${trimmed}" already exists.` };
  }
  if (existingFiles.some((file) => file.toLowerCase() === lower)) {
    return { ok: false, error: `A file named "${trimmed}" already exists.` };
  }
  return { ok: true, path: trimmed };
}

export type ReactFileTreeNode =
  | {
      readonly kind: "folder";
      readonly name: string;
      readonly path: string;
      readonly children: ReactFileTreeNode[];
    }
  | {
      readonly kind: "file";
      readonly name: string;
      readonly path: string;
    };

/** Builds a sorted folder-first tree from project files and explicit (possibly empty) folders. */
export function buildReactFileTree(
  files: readonly ReactProjectFile[],
  folders: readonly string[] = [],
): ReactFileTreeNode[] {
  const root: ReactFileTreeNode[] = [];

  const ensureFolder = (folderPath: string): Extract<ReactFileTreeNode, { kind: "folder" }> => {
    const parts = folderPath.split("/").filter(Boolean);
    let currentList = root;
    let currentPath = "";
    let node!: Extract<ReactFileTreeNode, { kind: "folder" }>;
    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      let existing = currentList.find(
        (entry): entry is Extract<ReactFileTreeNode, { kind: "folder" }> =>
          entry.kind === "folder" && entry.path.toLowerCase() === currentPath.toLowerCase(),
      );
      if (!existing) {
        existing = { kind: "folder", name: part, path: currentPath, children: [] };
        currentList.push(existing);
      }
      node = existing;
      currentList = existing.children;
    }
    return node;
  };

  for (const folder of folders) {
    const clean = folder.trim().replace(/^\/+|\/+$/g, "");
    if (clean) ensureFolder(clean);
  }

  for (const file of files) {
    const parts = file.name.split("/").filter(Boolean);
    if (parts.length === 0) continue;
    const fileName = parts[parts.length - 1];
    if (parts.length === 1) {
      root.push({ kind: "file", name: fileName, path: file.name });
    } else {
      const parent = ensureFolder(parts.slice(0, -1).join("/"));
      parent.children.push({ kind: "file", name: fileName, path: file.name });
    }
  }

  const sortNodes = (nodes: ReactFileTreeNode[]): ReactFileTreeNode[] => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
    for (const node of nodes) {
      if (node.kind === "folder") sortNodes(node.children);
    }
    return nodes;
  };

  return sortNodes(root);
}

/** Starter boilerplate when the user creates a new tab. */
export function templateForNewFile(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".css")) {
    return `/* ${name} */\n`;
  }
  if (lower.endsWith(".json")) {
    return `{\n  "title": "Sample data"\n}\n`;
  }
  if (lower.endsWith(".tsx") || lower.endsWith(".jsx")) {
    const base =
      name
        .split("/")
        .pop()
        ?.replace(/\.[^.]+$/, "") ?? "Component";
    const componentName = base.replace(/[^A-Za-z0-9]/g, "").replace(/^[^A-Za-z]+/, "") || "Component";
    const capitalized = componentName[0].toUpperCase() + componentName.slice(1);
    return `export function ${capitalized}() {\n  return <div className="text-sm text-slate-600">${capitalized}</div>;\n}\n`;
  }
  return `export function helper(value: string) {\n  return value;\n}\n`;
}

export function parseReactProject(text: string): ReactProject {
  if (!text.trim()) {
    return {
      tailwind: true,
      files: [
        { name: REACT_ENTRY_FILE, content: "" },
        { name: REACT_STYLE_FILE, content: "" },
      ],
    };
  }

  try {
    const parsed = JSON.parse(text) as {
      files?: unknown;
      folders?: unknown;
      tailwind?: unknown;
    };
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.files)) {
      const files: ReactProjectFile[] = [];
      const seen = new Set<string>();
      for (const entry of parsed.files) {
        if (!entry || typeof entry !== "object") continue;
        const record = entry as { name?: unknown; content?: unknown };
        if (typeof record.name !== "string" || typeof record.content !== "string") continue;
        const name = record.name.trim();
        if (!name || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        files.push({ name, content: record.content });
      }
      const folders: string[] = [];
      if (Array.isArray(parsed.folders)) {
        const seenFolders = new Set<string>();
        for (const item of parsed.folders) {
          if (typeof item !== "string") continue;
          const clean = item.trim().replace(/^\/+|\/+$/g, "");
          if (!clean || seenFolders.has(clean.toLowerCase())) continue;
          seenFolders.add(clean.toLowerCase());
          folders.push(clean);
        }
      }
      if (files.length > 0) {
        return {
          files,
          ...(folders.length > 0 ? { folders } : {}),
          tailwind: typeof parsed.tailwind === "boolean" ? parsed.tailwind : true,
        };
      }
    }
  } catch {
    // Raw JSX/TSX code pasted directly (e.g. from the homepage omnibar) lands in App.tsx.
  }

  return {
    tailwind: true,
    files: [
      { name: REACT_ENTRY_FILE, content: text },
      { name: REACT_STYLE_FILE, content: "" },
    ],
  };
}

export function stringifyReactProject(project: ReactProject): string {
  return JSON.stringify({
    tailwind: project.tailwind,
    ...(project.folders && project.folders.length > 0 ? { folders: project.folders } : {}),
    files: project.files.map((file) => ({ name: file.name, content: file.content })),
  });
}

const VALID_NPM_SPECIFIER =
  /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[0-9A-Za-z._+-]+)?(?:\/[A-Za-z0-9._/@+-]+)?$/;

export type ResolvedPackageImport =
  | { readonly kind: "core"; readonly specifier: string; readonly url: string }
  | { readonly kind: "cdn-js"; readonly specifier: string; readonly url: string }
  | { readonly kind: "cdn-css"; readonly specifier: string; readonly url: string }
  | { readonly kind: "invalid"; readonly specifier: string; readonly reason: string };

/** Splits an npm bare specifier into `{ pkgName, subpath }` (without version). */
function splitPackageSpecifier(specifier: string): {
  readonly pkgName: string;
  readonly subpath: string;
  readonly hasExplicitVersion: boolean;
} {
  if (specifier.startsWith("@")) {
    const parts = specifier.split("/");
    const scope = parts[0];
    const nameAndVer = parts[1] ?? "";
    const atIdx = nameAndVer.indexOf("@");
    const pkgName = atIdx === -1 ? `${scope}/${nameAndVer}` : `${scope}/${nameAndVer.slice(0, atIdx)}`;
    const subpath = parts.length > 2 ? `/${parts.slice(2).join("/")}` : "";
    return { pkgName, subpath, hasExplicitVersion: atIdx !== -1 };
  }
  const slashIdx = specifier.indexOf("/");
  const head = slashIdx === -1 ? specifier : specifier.slice(0, slashIdx);
  const subpath = slashIdx === -1 ? "" : specifier.slice(slashIdx);
  const atIdx = head.indexOf("@");
  const pkgName = atIdx === -1 ? head : head.slice(0, atIdx);
  return { pkgName, subpath, hasExplicitVersion: atIdx !== -1 };
}

function normalizeDepVersion(raw: string): string | null {
  const cleaned = raw.trim().replace(/^[\^~>=<\s]+/, "");
  if (!cleaned || cleaned === "*" || cleaned === "latest") return null;
  if (!/^[0-9A-Za-z._+-]+$/.test(cleaned)) return null;
  return cleaned;
}

/** Reads `dependencies` from `package.json` when present and valid JSON. */
export function parsePackageJsonDependencies(files: readonly ReactProjectFile[]): Record<string, string> {
  const pkgFile = files.find((file) => file.name.toLowerCase() === REACT_PACKAGE_JSON_FILE);
  if (!pkgFile) return {};
  try {
    const parsed = JSON.parse(pkgFile.content) as { dependencies?: unknown };
    if (!parsed || typeof parsed !== "object" || !parsed.dependencies || typeof parsed.dependencies !== "object") {
      return {};
    }
    const deps: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.dependencies as Record<string, unknown>)) {
      if (typeof value === "string" && key.trim()) deps[key.trim()] = value.trim();
    }
    return deps;
  } catch {
    return {};
  }
}

/** Adds or updates a dependency inside `package.json` (creating `package.json` if missing). */
export function upsertPackageJsonDependency(project: ReactProject, pkgName: string, version: string): ReactProject {
  const existing = project.files.find((file) => file.name.toLowerCase() === REACT_PACKAGE_JSON_FILE);
  let doc: Record<string, unknown> = {
    name: "react-playground",
    private: true,
    dependencies: {
      react: REACT_CORE_VERSION,
      "react-dom": REACT_CORE_VERSION,
      tailwindcss: "4",
    },
  };
  if (existing) {
    try {
      const parsed = JSON.parse(existing.content);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        doc = { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      // Keep default structure if user broke package.json.
    }
  }
  const currentDeps =
    doc.dependencies && typeof doc.dependencies === "object" && !Array.isArray(doc.dependencies)
      ? { ...(doc.dependencies as Record<string, string>) }
      : {};
  currentDeps[pkgName] = version;
  doc.dependencies = currentDeps;
  const content = `${JSON.stringify(doc, null, 2)}\n`;

  if (existing) {
    return {
      ...project,
      files: project.files.map((file) => (file.name === existing.name ? { ...file, content } : file)),
    };
  }
  return {
    ...project,
    files: [...project.files, { name: REACT_PACKAGE_JSON_FILE, content }],
  };
}

/** Removes a dependency from `package.json` if present. */
export function removePackageJsonDependency(project: ReactProject, pkgName: string): ReactProject {
  const existing = project.files.find((file) => file.name.toLowerCase() === REACT_PACKAGE_JSON_FILE);
  if (!existing) return project;
  try {
    const parsed = JSON.parse(existing.content) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || !parsed.dependencies || typeof parsed.dependencies !== "object") {
      return project;
    }
    const deps = { ...(parsed.dependencies as Record<string, string>) };
    delete deps[pkgName];
    const content = `${JSON.stringify({ ...parsed, dependencies: deps }, null, 2)}\n`;
    return {
      ...project,
      files: project.files.map((file) => (file.name === existing.name ? { ...file, content } : file)),
    };
  } catch {
    return project;
  }
}

/**
 * Resolves a bare package specifier to either the pinned React 19 runtime,
 * a version declared in `package.json`, a curated React 19–compatible CDN entry,
 * or an arbitrary `esm.sh` fallback that externalizes React.
 */
export function resolvePackageSpecifier(
  specifier: string,
  declaredDeps: Readonly<Record<string, string>> = {},
): ResolvedPackageImport {
  if (specifier in REACT_CORE_IMPORT_MAP) {
    return { kind: "core", specifier, url: REACT_CORE_IMPORT_MAP[specifier] };
  }

  if (specifier.includes("..") || specifier.includes("//") || !VALID_NPM_SPECIFIER.test(specifier)) {
    return {
      kind: "invalid",
      specifier,
      reason: `Unsupported package import "${specifier}".`,
    };
  }

  const { pkgName, subpath, hasExplicitVersion } = splitPackageSpecifier(specifier);
  const declaredRaw = !hasExplicitVersion ? declaredDeps[pkgName] : undefined;
  const declaredVersion = declaredRaw ? normalizeDepVersion(declaredRaw) : null;

  if (specifier.toLowerCase().endsWith(".css")) {
    const versioned = declaredVersion ? `${pkgName}@${declaredVersion}${subpath}` : specifier;
    return {
      kind: "cdn-css",
      specifier,
      url: `https://esm.sh/${versioned}`,
    };
  }

  if (declaredVersion) {
    return {
      kind: "cdn-js",
      specifier,
      url: `https://esm.sh/${pkgName}@${declaredVersion}${subpath}?external=react,react-dom`,
    };
  }

  const exactCurated = CURATED_REACT_PACKAGES.find((pkg) => pkg.name === specifier);
  if (exactCurated) {
    return { kind: "cdn-js", specifier, url: exactCurated.url };
  }

  // Handle subpaths of curated packages (e.g. `date-fns/locale`, `lucide-react/dynamic`).
  const prefixCurated = CURATED_REACT_PACKAGES.find(
    (pkg) => !pkg.name.includes("/") && specifier.startsWith(`${pkg.name}/`),
  );
  if (prefixCurated) {
    const sub = specifier.slice(prefixCurated.name.length);
    const query = prefixCurated.peerReact ? "?external=react,react-dom" : "";
    return {
      kind: "cdn-js",
      specifier,
      url: `https://esm.sh/${prefixCurated.name}@${prefixCurated.version}${sub}${query}`,
    };
  }

  return {
    kind: "cdn-js",
    specifier,
    url: `https://esm.sh/${specifier}?external=react,react-dom`,
  };
}

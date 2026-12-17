import { gunzipSync, gzipSync } from "fflate";

import { normalizeFolderPath, validateFolderName } from "../../components/file-explorer/tree.ts";
import type { ClientDbAdapter } from "../../lib/client-db/adapter.ts";
import { base64ToBytes, bytesToBase64 } from "../../lib/devtools/shared/encoding.ts";

export type MarkdownDoc = {
  id: string;
  title: string;
  content: string;
  folder?: string;
  createdAt: number;
  updatedAt: number;
};

export type MarkdownDocState = {
  docs: MarkdownDoc[];
  activeId: string;
  folders?: string[];
};

export type MarkdownTemplate = {
  id: string;
  label: string;
  description: string;
  title: string;
  content: string;
};

export type MarkdownStats = {
  words: number;
  characters: number;
  lines: number;
  headings: number;
  readingMinutes: number;
};

export type SharedMarkdownDoc = {
  title: string;
  content: string;
};

export type EncodedSharedDocResult = {
  hash: string;
  tooLarge: boolean;
};

export const SHARED_DOC_HASH_PARAM = "doc";
export const SHARED_DOC_HASH_PREFIX = `#${SHARED_DOC_HASH_PARAM}=`;
export const MAX_SHARED_DOC_HASH_LENGTH = 24_000;
const MAX_DECOMPRESSED_DOC_BYTES = 512_000;
const DEFAULT_DOC_TITLE = "Untitled document";
const WORDS_PER_MINUTE = 200;

export const MARKDOWN_TEMPLATES: readonly MarkdownTemplate[] = [
  {
    id: "readme",
    label: "Project README",
    description: "Package overview, status table, install commands, usage snippet, and license.",
    title: "Project README",
    content: `# Package Name

Short description of what this package does and who it is for.

| Check | Status | Notes |
| --- | --- | --- |
| Build | Passing | Node 20+ |
| Tests | 142 passed | Unit and integration |
| License | MIT | Open source |

## Installation

\`\`\`bash
pnpm add package-name
\`\`\`

## Usage

\`\`\`ts
import { formatReport } from "package-name";

const output = formatReport({
  title: "Weekly Metrics",
  items: [12, 18, 24],
});

console.log(output);
\`\`\`

## License

MIT. See \`LICENSE\` for details.
`,
  },
  {
    id: "meeting-notes",
    label: "Meeting Notes",
    description: "Attendee table, agenda, action item checkboxes, and decisions.",
    title: "Meeting Notes",
    content: `# Weekly Product Sync

| Field | Details |
| --- | --- |
| Date | 2026-03-18 |
| Facilitator | Priya Nair |
| Attendees | Priya, Sam, Jordan, Mei |

## Agenda

1. Review release readiness for v2.4
2. Confirm API rate-limit defaults
3. Assign documentation updates

## Action Items

- [x] Share staging benchmark results with engineering
- [ ] Update onboarding screenshots before Friday
- [ ] Publish changelog draft for review
- [ ] Verify backup restore script in staging

## Decisions

- Keep the default request timeout at 15 seconds for v2.4.
- Ship the CSV export improvement behind a workspace flag first.
`,
  },
  {
    id: "tech-spec",
    label: "Technical Spec",
    description: "Problem statement, Mermaid flow diagram, API table, math formula, and rollout checklist.",
    title: "Technical Spec",
    content: `# Event Ingestion Pipeline

## Problem

Client telemetry bursts drop events when traffic spikes above 5,000 requests per second. We need bounded buffering and predictable backpressure without blocking user requests.

## Architecture

\`\`\`mermaid
flowchart LR
  Client[Browser Client] --> Edge[Edge Collector]
  Edge --> Queue[Bounded Queue]
  Queue --> Worker[Batch Writer]
  Worker --> Store[(Analytics DB)]
\`\`\`

## API Surface

| Method | Path | Purpose | Status Codes |
| --- | --- | --- | --- |
| POST | \`/v1/events\` | Accept a batch of client events | 202, 400, 429 |
| GET | \`/v1/events/health\` | Report queue depth and worker health | 200, 503 |

## Throughput Budget

Target queue drain rate must stay above peak arrival rate with headroom:

$$
R_{\\text{drain}} \\ge 1.25 \\times \\lambda_{\\text{peak}} \\quad\\text{and}\\quad T_{\\text{flush}} = \\frac{B_{\\max}}{R_{\\text{drain}}}
$$

## Rollout Checklist

- [ ] Enable dual-write in staging for 48 hours
- [ ] Confirm p99 ingest latency stays under 40 ms
- [ ] Alert when queue occupancy exceeds 70%
- [ ] Switch production traffic in 10%, 50%, and 100% steps
`,
  },
  {
    id: "cheat-sheet",
    label: "Markdown Cheat Sheet",
    description: "Headings, inline formatting, links, images, task lists, tables, code, math, and quotes.",
    title: "Markdown Cheat Sheet",
    content: `# Heading 1

## Heading 2

### Heading 3

Write **bold**, *italic*, ~~strikethrough~~, and \`inline code\` in any paragraph.

## Links and Images

Visit the [CommonMark Spec](https://commonmark.org/) for syntax reference.

![Placeholder sample diagram](https://placehold.co/600x180/png?text=Markdown+Preview)

## Task List

- [x] Headings and inline formatting
- [x] Tables and fenced code blocks
- [ ] Share or export the finished document

## Table

| Syntax | Result | Shortcut |
| --- | --- | --- |
| \`**text**\` | **Bold** | Cmd/Ctrl + B |
| \`*text*\` | *Italic* | Cmd/Ctrl + I |
| \`\` \`code\` \`\` | \`Inline code\` | Cmd/Ctrl + E |

## Code Block

\`\`\`javascript
function wordCount(text) {
  return text.trim() ? text.trim().split(/\\s+/).length : 0;
}

console.log(wordCount("Hello Markdown"));
\`\`\`

## Math

Inline math like $a^2 + b^2 = c^2$ renders alongside text.

$$
\\int_{0}^{\\infty} e^{-x^2} \\, dx = \\frac{\\sqrt{\\pi}}{2}
$$

## Blockquote

> Good technical writing stays direct, concrete, and easy to scan.
`,
  },
];

function createDocId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeTitle(title: string | undefined): string {
  const trimmed = typeof title === "string" ? title.trim() : "";
  return trimmed || DEFAULT_DOC_TITLE;
}

function normalizeFolders(folders: readonly string[] | undefined): string[] {
  if (!folders || folders.length === 0) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of folders) {
    const clean = normalizeFolderPath(entry);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

function collectExistingFolders(state: MarkdownDocState): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const addWithAncestors = (rawPath: string | undefined) => {
    const clean = normalizeFolderPath(rawPath);
    if (!clean) return;
    let current = "";
    for (const part of clean.split("/")) {
      current = current ? `${current}/${part}` : part;
      const key = current.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(current);
      }
    }
  };
  for (const folder of state.folders ?? []) {
    addWithAncestors(folder);
  }
  for (const doc of state.docs) {
    addWithAncestors(doc.folder);
  }
  return result;
}

export function createBlankDoc(title?: string, folder?: string): MarkdownDoc {
  const now = Date.now();
  const cleanFolder = normalizeFolderPath(folder);
  return {
    id: createDocId(),
    title: normalizeTitle(title),
    content: "",
    ...(cleanFolder ? { folder: cleanFolder } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export function createInitialDocState(): MarkdownDocState {
  const doc = createBlankDoc(DEFAULT_DOC_TITLE);
  return {
    docs: [doc],
    activeId: doc.id,
    folders: [],
  };
}

export function createDocFromTemplate(templateId: string, folder?: string): MarkdownDoc {
  const template = MARKDOWN_TEMPLATES.find((entry) => entry.id === templateId);
  if (!template) {
    return createBlankDoc(undefined, folder);
  }
  const now = Date.now();
  const cleanFolder = normalizeFolderPath(folder);
  return {
    id: createDocId(),
    title: template.title,
    content: template.content,
    ...(cleanFolder ? { folder: cleanFolder } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export function duplicateDoc(doc: MarkdownDoc): MarkdownDoc {
  const now = Date.now();
  const baseTitle = normalizeTitle(doc.title);
  const cleanFolder = normalizeFolderPath(doc.folder);
  return {
    id: createDocId(),
    title: `${baseTitle} (Copy)`,
    content: doc.content,
    ...(cleanFolder ? { folder: cleanFolder } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export function updateDocContent(state: MarkdownDocState, id: string, content: string): MarkdownDocState {
  const now = Date.now();
  let changed = false;
  const docs = state.docs.map((doc) => {
    if (doc.id !== id) return doc;
    if (doc.content === content) return doc;
    changed = true;
    return { ...doc, content, updatedAt: now };
  });
  return changed ? { ...state, docs } : state;
}

export function renameDoc(state: MarkdownDocState, id: string, title: string): MarkdownDocState {
  const normalized = normalizeTitle(title);
  const now = Date.now();
  let changed = false;
  const docs = state.docs.map((doc) => {
    if (doc.id !== id) return doc;
    if (doc.title === normalized) return doc;
    changed = true;
    return { ...doc, title: normalized, updatedAt: now };
  });
  return changed ? { ...state, docs } : state;
}

export function deleteDoc(state: MarkdownDocState, id: string): MarkdownDocState {
  const index = state.docs.findIndex((doc) => doc.id === id);
  if (index === -1) return state;

  const folders = normalizeFolders(state.folders);
  const remaining = state.docs.filter((doc) => doc.id !== id);
  if (remaining.length === 0) {
    return {
      ...createInitialDocState(),
      folders,
    };
  }

  const nextActiveId =
    state.activeId === id ? (remaining[Math.min(index, remaining.length - 1)]?.id ?? remaining[0]!.id) : state.activeId;

  return {
    docs: remaining,
    activeId: remaining.some((doc) => doc.id === nextActiveId) ? nextActiveId : remaining[0]!.id,
    folders,
  };
}

export function createFolder(
  state: MarkdownDocState,
  rawPath: string,
):
  | { readonly ok: true; readonly path: string; readonly state: MarkdownDocState }
  | { readonly ok: false; readonly error: string } {
  const validation = validateFolderName(rawPath, collectExistingFolders(state), {
    allowSpaces: true,
    placeholderExample: "notes or docs/specs",
  });
  if (!validation.ok) {
    return validation;
  }
  const nextFolders = normalizeFolders([...(state.folders ?? []), validation.path]);
  return {
    ok: true,
    path: validation.path,
    state: {
      ...state,
      folders: nextFolders,
    },
  };
}

export function deleteFolder(state: MarkdownDocState, folderPath: string): MarkdownDocState {
  const normalizedTarget = normalizeFolderPath(folderPath);
  if (!normalizedTarget) return state;

  const lowerTarget = normalizedTarget.toLowerCase();
  const prefix = `${lowerTarget}/`;
  const matchesTarget = (candidate: string | undefined): boolean => {
    const clean = normalizeFolderPath(candidate).toLowerCase();
    return clean === lowerTarget || clean.startsWith(prefix);
  };

  const remainingFolders = normalizeFolders(state.folders).filter((folder) => !matchesTarget(folder));
  const remainingDocs = state.docs.filter((doc) => !matchesTarget(doc.folder));

  if (remainingDocs.length === 0) {
    const fresh = createBlankDoc(DEFAULT_DOC_TITLE);
    return {
      docs: [fresh],
      activeId: fresh.id,
      folders: remainingFolders,
    };
  }

  const activeStillExists = remainingDocs.some((doc) => doc.id === state.activeId);
  return {
    docs: remainingDocs,
    activeId: activeStillExists ? state.activeId : remainingDocs[0]!.id,
    folders: remainingFolders,
  };
}

export function importMarkdownFile(filename: string, content: string, folder?: string): MarkdownDoc {
  const basename = filename.split(/[\\/]/).pop() ?? "";
  const withoutExtension = basename.replace(/\.(?:markdown|mdown|mkd|md|txt)$/i, "");
  const cleanTitle = withoutExtension.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  const cleanFolder = normalizeFolderPath(folder);
  const now = Date.now();
  return {
    id: createDocId(),
    title: normalizeTitle(cleanTitle),
    content,
    ...(cleanFolder ? { folder: cleanFolder } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export function parseStoredDoc(value: unknown): MarkdownDoc | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    !record.id.trim() ||
    typeof record.title !== "string" ||
    typeof record.content !== "string"
  ) {
    return null;
  }
  const now = Date.now();
  const createdAt = typeof record.createdAt === "number" && Number.isFinite(record.createdAt) ? record.createdAt : now;
  const updatedAt =
    typeof record.updatedAt === "number" && Number.isFinite(record.updatedAt) ? record.updatedAt : createdAt;
  const folder = typeof record.folder === "string" ? normalizeFolderPath(record.folder) : "";

  return {
    id: record.id,
    title: normalizeTitle(record.title),
    content: record.content,
    ...(folder ? { folder } : {}),
    createdAt,
    updatedAt,
  };
}

export function normalizeDocState(state: MarkdownDocState): MarkdownDocState {
  const folders = normalizeFolders(state.folders);
  if (state.docs.length === 0) {
    return {
      ...createInitialDocState(),
      folders,
    };
  }
  const seen = new Set<string>();
  const docs: MarkdownDoc[] = [];
  for (const entry of state.docs) {
    const parsed = parseStoredDoc(entry);
    if (parsed && !seen.has(parsed.id)) {
      seen.add(parsed.id);
      docs.push(parsed);
    }
  }
  if (docs.length === 0) {
    return {
      ...createInitialDocState(),
      folders,
    };
  }
  const activeId = seen.has(state.activeId) ? state.activeId : docs[0]!.id;
  return { docs, activeId, folders };
}

export function computeMarkdownStats(content: string): MarkdownStats {
  if (!content) {
    return {
      words: 0,
      characters: 0,
      lines: 0,
      headings: 0,
      readingMinutes: 0,
    };
  }

  const trimmed = content.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const characters = content.length;
  const rawLines = content.split(/\r\n|\r|\n/);
  const lines = rawLines.length;

  let headings = 0;
  let activeFence: "`" | "~" | null = null;
  let activeFenceLength = 0;

  for (const line of rawLines) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      const char = marker[0] as "`" | "~";
      if (!activeFence) {
        activeFence = char;
        activeFenceLength = marker.length;
      } else if (
        activeFence === char &&
        marker.length >= activeFenceLength &&
        /^\s*$/.test(line.slice(fenceMatch[0].length))
      ) {
        activeFence = null;
        activeFenceLength = 0;
      }
      continue;
    }

    if (!activeFence && /^\s{0,3}#{1,6}(?:\s|$)/.test(line)) {
      headings += 1;
    }
  }

  const readingMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));

  return {
    words,
    characters,
    lines,
    headings,
    readingMinutes,
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function extractSharedDocToken(hash: string): string | null {
  const trimmed = hash.trim();
  if (!trimmed) return null;
  const withoutHash = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  if (!withoutHash) return null;

  for (const part of withoutHash.split("&")) {
    if (part.startsWith(`${SHARED_DOC_HASH_PARAM}=`)) {
      const value = part.slice(SHARED_DOC_HASH_PARAM.length + 1).trim();
      if (!value) return null;
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

/**
 * Encodes a document into a private `#doc=` URL hash using gzip + base64url.
 * Returns `{ hash: "", tooLarge: true }` when the encoded hash exceeds the safe URL budget.
 */
export function encodeSharedDoc(doc: SharedMarkdownDoc): EncodedSharedDocResult {
  const payload = JSON.stringify({
    v: 1,
    t: normalizeTitle(doc.title),
    c: doc.content,
  });
  const compressed = gzipSync(new TextEncoder().encode(payload), { level: 9 });
  const hash = `${SHARED_DOC_HASH_PREFIX}${bytesToBase64Url(compressed)}`;
  if (hash.length > MAX_SHARED_DOC_HASH_LENGTH) {
    return { hash: "", tooLarge: true };
  }
  return { hash, tooLarge: false };
}

/** Decodes a `#doc=` URL hash safely, returning `null` for missing, corrupt, or oversized input. */
export function decodeSharedDoc(hash: string): SharedMarkdownDoc | null {
  const token = extractSharedDocToken(hash);
  if (!token || token.length > MAX_SHARED_DOC_HASH_LENGTH * 2) {
    return null;
  }

  let compressed: Uint8Array;
  try {
    compressed = base64ToBytes(token);
  } catch {
    return null;
  }

  let decompressed: Uint8Array;
  try {
    decompressed = gunzipSync(compressed);
  } catch {
    return null;
  }

  if (decompressed.byteLength > MAX_DECOMPRESSED_DOC_BYTES) {
    return null;
  }

  let jsonText: string;
  try {
    jsonText = new TextDecoder("utf-8", { fatal: true }).decode(decompressed);
  } catch {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const rawTitle = typeof record.t === "string" ? record.t : typeof record.title === "string" ? record.title : null;
  const rawContent =
    typeof record.c === "string" ? record.c : typeof record.content === "string" ? record.content : null;

  if (rawTitle === null || rawContent === null) {
    return null;
  }

  return {
    title: normalizeTitle(rawTitle),
    content: rawContent,
  };
}

export const MARKDOWN_DOCS_COLLECTION = "markdown-editor:docs";
export const MARKDOWN_META_COLLECTION = "markdown-editor:meta";
const MARKDOWN_WORKSPACE_META_ID = "workspace";

type MarkdownWorkspaceMeta = {
  id: typeof MARKDOWN_WORKSPACE_META_ID;
  activeId: string;
  order: string[];
  folders?: string[];
  updatedAt: number;
};

export type MarkdownWorkspaceMetaInput = {
  activeId: string;
  order: readonly string[];
  folders?: readonly string[];
};

function buildWorkspaceMetaRecord(meta: MarkdownWorkspaceMetaInput): MarkdownWorkspaceMeta {
  return {
    id: MARKDOWN_WORKSPACE_META_ID,
    activeId: meta.activeId,
    order: [...meta.order],
    ...(meta.folders ? { folders: normalizeFolders(meta.folders) } : {}),
    updatedAt: Date.now(),
  };
}

function applyDocumentOrder(docs: readonly MarkdownDoc[], order?: readonly string[]): MarkdownDoc[] {
  if (!order || order.length === 0) {
    return [...docs].sort((a, b) => a.createdAt - b.createdAt);
  }
  const byId = new Map(docs.map((doc) => [doc.id, doc] as const));
  const result: MarkdownDoc[] = [];
  for (const id of order) {
    const doc = byId.get(id);
    if (doc) {
      result.push(doc);
      byId.delete(id);
    }
  }
  for (const remaining of byId.values()) {
    result.push(remaining);
  }
  return result;
}

export async function loadMarkdownDocState(db: ClientDbAdapter): Promise<MarkdownDocState | null> {
  const [rawDocs, meta] = await Promise.all([
    db.list<MarkdownDoc>(MARKDOWN_DOCS_COLLECTION),
    db.get<MarkdownWorkspaceMeta>(MARKDOWN_META_COLLECTION, MARKDOWN_WORKSPACE_META_ID),
  ]);
  const parsed: MarkdownDoc[] = [];
  const seen = new Set<string>();
  for (const entry of rawDocs) {
    const doc = parseStoredDoc(entry);
    if (doc && !seen.has(doc.id)) {
      seen.add(doc.id);
      parsed.push(doc);
    }
  }
  if (parsed.length === 0) return null;
  const order = Array.isArray(meta?.order) ? meta.order.filter((id): id is string => typeof id === "string") : [];
  const folders = Array.isArray(meta?.folders)
    ? normalizeFolders(meta.folders.filter((folder): folder is string => typeof folder === "string"))
    : [];
  const docs = applyDocumentOrder(parsed, order);
  const activeId = typeof meta?.activeId === "string" && seen.has(meta.activeId) ? meta.activeId : docs[0]!.id;
  return { docs, activeId, folders };
}

export async function saveMarkdownDocument(
  db: ClientDbAdapter,
  doc: MarkdownDoc,
  meta?: MarkdownWorkspaceMetaInput,
): Promise<void> {
  await db.put(MARKDOWN_DOCS_COLLECTION, doc);
  if (meta) {
    await db.put<MarkdownWorkspaceMeta>(MARKDOWN_META_COLLECTION, buildWorkspaceMetaRecord(meta));
  }
}

export async function deleteMarkdownDocument(
  db: ClientDbAdapter,
  id: string,
  meta?: MarkdownWorkspaceMetaInput,
): Promise<void> {
  await db.delete(MARKDOWN_DOCS_COLLECTION, id);
  if (meta) {
    await db.put<MarkdownWorkspaceMeta>(MARKDOWN_META_COLLECTION, buildWorkspaceMetaRecord(meta));
  }
}

export async function saveMarkdownWorkspaceMeta(db: ClientDbAdapter, meta: MarkdownWorkspaceMetaInput): Promise<void> {
  await db.put<MarkdownWorkspaceMeta>(MARKDOWN_META_COLLECTION, buildWorkspaceMetaRecord(meta));
}

export async function saveAllMarkdownDocs(db: ClientDbAdapter, state: MarkdownDocState): Promise<void> {
  const normalized = normalizeDocState(state);
  await Promise.all([
    db.replaceAll(MARKDOWN_DOCS_COLLECTION, normalized.docs),
    db.put<MarkdownWorkspaceMeta>(
      MARKDOWN_META_COLLECTION,
      buildWorkspaceMetaRecord({
        activeId: normalized.activeId,
        order: normalized.docs.map((doc) => doc.id),
        folders: normalized.folders ?? [],
      }),
    ),
  ]);
}

export function slugifyFilename(title: string, ext: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");

  const cleanExt =
    ext
      .trim()
      .replace(/^\.+/, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "") || "md";
  return `${slug || "document"}.${cleanExt}`;
}

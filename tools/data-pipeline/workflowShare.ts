import { deflateSync, inflateSync } from "fflate";

import { base64ToBytes, bytesToBase64 } from "../../lib/devtools/shared/encoding.ts";
import {
  parseWorkflowJson,
  serializeWorkflow,
  topologicalSort,
  type ParsedWorkflowResult,
  type WorkflowGraph,
  type WorkflowNodeRecord,
} from "./workflowTypes.ts";

export const WORKFLOW_STUDIO_PATH = "/devtools/data-pipeline";
export const WORKFLOW_HASH_PARAM = "workflow";
export const WORKFLOW_HASH_PREFIX = `#${WORKFLOW_HASH_PARAM}=`;
export const WORKFLOW_TEMPLATE_PARAM = "template";

export const MAX_ENCODED_WORKFLOW_HASH_CHARS = 65_536;
export const MAX_DECOMPRESSED_WORKFLOW_BYTES = 262_144;
export const MAX_SHARED_WORKFLOW_NODES = 120;

const INPUT_TYPE_IDS = new Set(["input.files", "input.text"]);
const OUTPUT_TYPE_IDS = new Set(["output.preview", "output.zip"]);

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Encodes a v2 WorkflowGraph into a compact URL-safe token using raw deflate + base64url.
 * Kept hash-only so shared recipes never leave the browser in server/CDN logs.
 */
export function encodeWorkflowHash(graph: WorkflowGraph): string {
  const json = serializeWorkflow(graph);
  const compressed = deflateSync(new TextEncoder().encode(json), { level: 9 });
  return bytesToBase64Url(compressed);
}

/** Extracts the raw `#workflow=<token>` payload from a location hash (or returns null). */
export function extractWorkflowHashToken(hash: string): string | null {
  const trimmed = hash.trim();
  if (!trimmed) return null;
  const withoutHash = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  if (!withoutHash) return null;
  // Support single-key (`#workflow=...`) and multi-key (`#foo=1&workflow=...`) hash fragments
  for (const part of withoutHash.split("&")) {
    if (part.startsWith(`${WORKFLOW_HASH_PARAM}=`)) {
      const value = part.slice(WORKFLOW_HASH_PARAM.length + 1).trim();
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
 * Decodes and validates a shared workflow hash/token into a WorkflowGraph.
 * Enforces strict encoded/decoded size and node limits before hydrating the canvas.
 */
export function decodeWorkflowHash(hashOrToken: string): ParsedWorkflowResult {
  const trimmed = hashOrToken.trim();
  const token =
    trimmed.startsWith("#") || trimmed.includes(`${WORKFLOW_HASH_PARAM}=`)
      ? extractWorkflowHashToken(trimmed)
      : trimmed;

  if (!token) {
    return { ok: false, error: "Shared workflow link is empty." };
  }
  if (token.length > MAX_ENCODED_WORKFLOW_HASH_CHARS) {
    return { ok: false, error: "Shared workflow link is too large to load." };
  }

  let compressed: Uint8Array;
  try {
    compressed = base64ToBytes(token);
  } catch {
    return { ok: false, error: "Shared workflow link is invalid or truncated." };
  }

  let decompressed: Uint8Array;
  try {
    decompressed = inflateSync(compressed);
  } catch {
    return { ok: false, error: "Could not decompress shared workflow link." };
  }

  if (decompressed.byteLength > MAX_DECOMPRESSED_WORKFLOW_BYTES) {
    return { ok: false, error: "Shared workflow exceeds the maximum supported size." };
  }

  let jsonText: string;
  try {
    jsonText = new TextDecoder("utf-8", { fatal: true }).decode(decompressed);
  } catch {
    return { ok: false, error: "Shared workflow link contains invalid UTF-8 data." };
  }

  const parsed = parseWorkflowJson(jsonText);
  if (!parsed.ok) return parsed;
  if (parsed.graph.nodes.length === 0) {
    return { ok: false, error: "Shared workflow contains no nodes." };
  }
  if (parsed.graph.nodes.length > MAX_SHARED_WORKFLOW_NODES) {
    return {
      ok: false,
      error: `Shared workflow has too many nodes (${parsed.graph.nodes.length} > ${MAX_SHARED_WORKFLOW_NODES}).`,
    };
  }
  return parsed;
}

/**
 * Builds a link that opens Workflow Studio pre-populated with a built-in template
 * (`?template=<id>`) or an arbitrary workflow graph (`#workflow=<encoded>`).
 */
export function buildWorkflowStudioHref(options: {
  readonly graph?: WorkflowGraph;
  readonly templateId?: string | null;
  readonly basePath?: string;
}): string {
  const base = options.basePath ?? WORKFLOW_STUDIO_PATH;
  const templateId = options.templateId?.trim();
  if (templateId) {
    return `${base}?${WORKFLOW_TEMPLATE_PARAM}=${encodeURIComponent(templateId)}`;
  }
  if (options.graph && options.graph.nodes.length > 0) {
    return `${base}${WORKFLOW_HASH_PREFIX}${encodeWorkflowHash(options.graph)}`;
  }
  return base;
}

export function formatWorkflowNodeTypeLabel(typeId: string): string {
  const raw = typeId.includes(".") ? typeId.slice(typeId.indexOf(".") + 1) : typeId;
  const ACRONYMS = new Set([
    "pdf",
    "pdfs",
    "csv",
    "json",
    "yaml",
    "xml",
    "html",
    "sql",
    "jwt",
    "url",
    "qr",
    "ocr",
    "exif",
    "zip",
    "mp3",
    "mp4",
    "gif",
    "heic",
    "jpg",
    "jpeg",
    "png",
    "webp",
    "avif",
    "svg",
    "css",
    "js",
    "ts",
    "utf8",
  ]);
  return raw
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => (ACRONYMS.has(part.toLowerCase()) ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)))
    .join(" ");
}

export function getWorkflowNodeDisplayLabel(node: WorkflowNodeRecord): string {
  const custom = node.label?.trim();
  return custom || formatWorkflowNodeTypeLabel(node.typeId);
}

export type WorkflowRecipeStep = {
  readonly id: string;
  readonly typeId: string;
  readonly label: string;
  readonly kind: "input" | "transform" | "output";
  readonly disabled: boolean;
};

export type WorkflowRecipeSummary = {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly inputCount: number;
  readonly outputCount: number;
  readonly branchCount: number;
  readonly steps: readonly WorkflowRecipeStep[];
};

/**
 * Produces a lightweight topological step summary of a WorkflowGraph without
 * importing the full node catalog or tool adapters (safe for blog bundles).
 */
export function summarizeWorkflowGraph(graph: WorkflowGraph): WorkflowRecipeSummary {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const sorted = topologicalSort(graph.nodes, graph.edges);
  const orderedIds = sorted.ok ? sorted.order : graph.nodes.map((node) => node.id);

  let inputCount = 0;
  let outputCount = 0;
  const incomingCount = new Map<string, number>();
  for (const node of graph.nodes) incomingCount.set(node.id, 0);
  for (const edge of graph.edges) {
    if (incomingCount.has(edge.target)) {
      incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
    }
  }

  const steps: WorkflowRecipeStep[] = [];
  for (const id of orderedIds) {
    const node = nodeById.get(id);
    if (!node) continue;
    const kind = INPUT_TYPE_IDS.has(node.typeId) ? "input" : OUTPUT_TYPE_IDS.has(node.typeId) ? "output" : "transform";
    if (kind === "input") inputCount += 1;
    if (kind === "output") outputCount += 1;
    steps.push({
      id: node.id,
      typeId: node.typeId,
      label: getWorkflowNodeDisplayLabel(node),
      kind,
      disabled: Boolean(node.disabled),
    });
  }

  const rootCount = graph.nodes.filter((node) => (incomingCount.get(node.id) ?? 0) === 0).length;

  return {
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    inputCount,
    outputCount,
    branchCount: Math.max(1, rootCount),
    steps,
  };
}

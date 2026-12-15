import type { SettingsSpec } from "../../lib/tool-framework/settings.ts";
import { parseRecipeJson } from "./engine.ts";
import type { PipelineValue } from "./operations.ts";

/**
 * Typed data kinds carried between workflow node ports.
 * - "text": UTF-8 string or raw bytes (data/devtools operations)
 * - "image" | "pdf" | "video" | "audio": media/document File[] batches
 * - "any-file": accepts/emits any File[] (e.g. File Input, Bundle ZIP, Output)
 * - "any": accepts/emits either text/bytes or files (e.g. Output Preview)
 */
export type PortKind = "text" | "image" | "pdf" | "video" | "audio" | "any-file" | "any";

export type NodeFamily = "input" | "image" | "pdf" | "video-audio" | "data" | "output";

export type PortDefinition = {
  readonly id: string;
  readonly label: string;
  readonly kind: PortKind;
  readonly optional?: boolean;
  readonly multiple?: boolean;
};

export type WorkflowNodePosition = {
  readonly x: number;
  readonly y: number;
};

export type WorkflowNodeRecord = {
  readonly id: string;
  readonly typeId: string;
  readonly label?: string;
  readonly position: WorkflowNodePosition;
  readonly settings: Record<string, unknown>;
  readonly disabled?: boolean;
};

export type WorkflowEdgeRecord = {
  readonly id: string;
  readonly source: string;
  readonly sourceHandle: string;
  readonly target: string;
  readonly targetHandle: string;
};

export type WorkflowGraph = {
  readonly version: 2;
  readonly nodes: readonly WorkflowNodeRecord[];
  readonly edges: readonly WorkflowEdgeRecord[];
};

export type NodePayload =
  | {
      readonly kind: "text";
      readonly value: PipelineValue;
      readonly previewLanguage?: string;
      readonly downloadName?: string;
    }
  | {
      readonly kind: "files";
      readonly fileKind: Exclude<PortKind, "text" | "any">;
      readonly files: readonly File[];
    };

export type NodeExecutionStatus = "idle" | "queued" | "running" | "done" | "cached" | "error" | "skipped" | "disabled";

export type NodeProgressInfo = {
  readonly completed: number;
  readonly total: number;
  readonly label: string;
};

export type NodeRunResult = {
  readonly nodeId: string;
  readonly status: NodeExecutionStatus;
  readonly durationMs: number;
  readonly inputBytes: number;
  readonly outputBytes: number;
  readonly inputSummary?: string;
  readonly outputSummary?: string;
  readonly inputPayload?: NodePayload;
  readonly outputPayload?: NodePayload;
  readonly progress?: NodeProgressInfo;
  readonly error?: {
    readonly message: string;
    readonly recovery?: string;
  };
  readonly cacheKey?: string;
  /** OPFS job IDs created by this node run (cleaned up when evicted or reset). */
  readonly opfsJobIds?: readonly string[];
};

export type WorkflowRunSnapshot = {
  readonly status: "idle" | "running" | "done" | "error" | "canceled";
  readonly startedAt: number | null;
  readonly totalDurationMs: number;
  readonly results: Readonly<Record<string, NodeRunResult>>;
  readonly executionOrder: readonly string[];
  readonly failedNodeId: string | null;
};

export type NodeExecutionBinding =
  | { readonly kind: "input-text" }
  | { readonly kind: "input-files"; readonly accept: string }
  | { readonly kind: "output-preview" }
  | { readonly kind: "output-zip" }
  | { readonly kind: "data-op"; readonly opId: string }
  | {
      readonly kind: "tool-worker" | "tool-main";
      readonly toolKey: string;
      readonly toolId: string;
      readonly engine?: "image" | "pdf" | "document-image" | "video" | "audio";
      readonly accept?: string;
      /**
       * "per-file": invoke the underlying tool once per input file so batch inputs
       * stay individual files instead of being wrapped in intermediate ZIPs.
       * "collect": pass all incoming files together (e.g. merge-pdf, combine-images, image-to-pdf).
       * "watermark-pdf": pass PDFs on primary port + optional image on secondary port.
       * "text": pass incoming text payload into the tool's `input.text` (e.g. CSV, Markdown→PDF, QR).
       * "text-pair": pass primary text (`in`) into `input.text` and secondary text (`secondary` port or fallback setting) into `input.secondary`.
       * "generator": 0-input source tool that generates text from settings (e.g. UUID, Password, Lorem).
       */
      readonly batchMode: "per-file" | "collect" | "watermark-pdf" | "text" | "text-pair" | "generator";
      readonly outputKind: Exclude<PortKind, "any">;
    }
  | {
      readonly kind: "native";
      readonly handlerId:
        | "blur-image-full"
        | "image-to-base64"
        | "base64-to-image"
        | "file-to-text"
        | "text-to-file"
        | "text-template"
        | "merge-text"
        | "rename-files"
        | "branch-filter";
    };

export type WorkflowNodeDefinition = {
  readonly typeId: string;
  readonly name: string;
  readonly shortName?: string;
  readonly family: NodeFamily;
  readonly group: string;
  readonly description: string;
  readonly keywords?: readonly string[];
  readonly iconName: string;
  readonly inputs: readonly PortDefinition[];
  readonly outputs: readonly PortDefinition[];
  readonly settingsSpec: SettingsSpec;
  readonly defaultSettings: Readonly<Record<string, unknown>>;
  readonly binding: NodeExecutionBinding;
  /** Compact 1-line summary rendered on the canvas node (e.g. "1920px · WebP · 80%"). */
  readonly summarize?: (settings: Readonly<Record<string, unknown>>) => string;
};

export const PORT_KIND_LABELS: Readonly<Record<PortKind, string>> = {
  text: "Text / Data",
  image: "Image",
  pdf: "PDF",
  video: "Video",
  audio: "Audio",
  "any-file": "Files",
  any: "Any",
};

/**
 * Checks whether an output port of `sourceKind` can feed an input port of `targetKind`.
 */
export function arePortsCompatible(sourceKind: PortKind, targetKind: PortKind): boolean {
  if (targetKind === "any" || sourceKind === "any") return true;
  if (sourceKind === targetKind) return true;
  if (targetKind === "any-file") {
    return (
      sourceKind === "image" ||
      sourceKind === "pdf" ||
      sourceKind === "video" ||
      sourceKind === "audio" ||
      sourceKind === "any-file"
    );
  }
  if (sourceKind === "any-file") {
    return targetKind === "image" || targetKind === "pdf" || targetKind === "video" || targetKind === "audio";
  }
  return false;
}

/**
 * Infers a PortKind from a browser File's MIME type and extension.
 */
export function detectFilePortKind(file: Pick<File, "name" | "type">): Exclude<PortKind, "text" | "any"> {
  const mime = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  if (mime === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|avif|gif|heic|heif|bmp|svg)$/.test(name)) return "image";
  if (mime.startsWith("video/") || /\.(mp4|webm|mov|m4v|mkv|avi)$/.test(name)) return "video";
  if (mime.startsWith("audio/") || /\.(mp3|wav|ogg|flac|m4a|aac|opus)$/.test(name)) return "audio";
  return "any-file";
}

/**
 * Returns true if adding edge (source -> target) would create a cycle in the graph.
 */
export function wouldCreateCycle(
  nodes: readonly Pick<WorkflowNodeRecord, "id">[],
  edges: readonly Pick<WorkflowEdgeRecord, "source" | "target">[],
  sourceId: string,
  targetId: string,
): boolean {
  if (sourceId === targetId) return true;
  const nodeIds = new Set(nodes.map((node) => node.id));
  if (!nodeIds.has(sourceId) || !nodeIds.has(targetId)) return false;

  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const list = adjacency.get(edge.source);
    if (list) list.push(edge.target);
    else adjacency.set(edge.source, [edge.target]);
  }

  // BFS from targetId: if we can reach sourceId, adding sourceId -> targetId closes a cycle.
  const visited = new Set<string>([targetId]);
  const queue: string[] = [targetId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const neighbors = adjacency.get(current);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (next === sourceId) return true;
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

export type TopologicalSortResult =
  { readonly ok: true; readonly order: readonly string[] } | { readonly ok: false; readonly error: string };

/**
 * Deterministic topological sort (Kahn's algorithm) ordered by node position (x then y)
 * when multiple nodes have zero in-degree.
 */
export function topologicalSort(
  nodes: readonly WorkflowNodeRecord[],
  edges: readonly WorkflowEdgeRecord[],
): TopologicalSortResult {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();

  for (const node of nodes) {
    inDegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }

  for (const edge of edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue;
    outgoing.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const comparePosition = (leftId: string, rightId: string): number => {
    const left = nodeById.get(leftId)!;
    const right = nodeById.get(rightId)!;
    if (left.position.x !== right.position.x) return left.position.x - right.position.x;
    if (left.position.y !== right.position.y) return left.position.y - right.position.y;
    return leftId.localeCompare(rightId);
  };

  const ready: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) ready.push(id);
  }
  ready.sort(comparePosition);

  const order: string[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    order.push(id);
    for (const next of outgoing.get(id) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        ready.push(next);
        ready.sort(comparePosition);
      }
    }
  }

  if (order.length !== nodes.length) {
    return {
      ok: false,
      error: "Workflow contains a circular connection. Remove the loop so data flows left to right.",
    };
  }

  return { ok: true, order };
}

/**
 * Clean left-to-right layered DAG layout (no external layout library needed).
 * Assigns each node to column = max(parent column) + 1 and distributes rows evenly.
 */
export function autoLayoutWorkflow(graph: WorkflowGraph): WorkflowGraph {
  const sorted = topologicalSort(graph.nodes, graph.edges);
  const order = sorted.ok ? sorted.order : graph.nodes.map((n) => n.id);
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  const incoming = new Map<string, string[]>();
  for (const node of graph.nodes) incoming.set(node.id, []);
  for (const edge of graph.edges) {
    if (nodeById.has(edge.source) && nodeById.has(edge.target)) {
      incoming.get(edge.target)!.push(edge.source);
    }
  }

  const layerById = new Map<string, number>();
  for (const id of order) {
    const parents = incoming.get(id) ?? [];
    if (parents.length === 0) {
      layerById.set(id, 0);
    } else {
      let maxParent = 0;
      for (const parentId of parents) {
        const parentLayer = layerById.get(parentId) ?? 0;
        if (parentLayer > maxParent) maxParent = parentLayer;
      }
      layerById.set(id, maxParent + 1);
    }
  }

  const columns = new Map<number, string[]>();
  for (const id of order) {
    const col = layerById.get(id) ?? 0;
    const list = columns.get(col);
    if (list) list.push(id);
    else columns.set(col, [id]);
  }

  // Sort nodes inside each column by average parent Y to minimize edge crossings.
  const yById = new Map<string, number>();
  const COL_GAP = 316;
  const ROW_GAP = 128;
  const START_X = 64;
  const CENTER_Y = 200;

  const sortedColIndices = [...columns.keys()].sort((a, b) => a - b);
  for (const col of sortedColIndices) {
    const ids = columns.get(col)!;
    ids.sort((a, b) => {
      const avgParentY = (nodeId: string): number => {
        const parents = incoming.get(nodeId) ?? [];
        if (parents.length === 0) return nodeById.get(nodeId)?.position.y ?? 0;
        let sum = 0;
        for (const p of parents) sum += yById.get(p) ?? nodeById.get(p)?.position.y ?? 0;
        return sum / parents.length;
      };
      const diff = avgParentY(a) - avgParentY(b);
      if (Math.abs(diff) > 1) return diff;
      return (nodeById.get(a)?.position.y ?? 0) - (nodeById.get(b)?.position.y ?? 0);
    });

    if (ids.length === 1) {
      const onlyId = ids[0];
      const parents = incoming.get(onlyId) ?? [];
      if (parents.length === 1) {
        const parentCol = layerById.get(parents[0]) ?? 0;
        const parentColCount = columns.get(parentCol)?.length ?? 1;
        if (parentColCount > 1) {
          // Stay aligned with this branch's parent so sibling branch edges don't cross through this node.
          yById.set(onlyId, yById.get(parents[0]) ?? CENTER_Y);
          continue;
        }
      }
    }

    const totalHeight = (ids.length - 1) * ROW_GAP;
    const startY = Math.max(48, Math.round(CENTER_Y - totalHeight / 2));
    ids.forEach((id, index) => {
      yById.set(id, startY + index * ROW_GAP);
    });
  }

  return {
    version: 2,
    nodes: graph.nodes.map((node) => ({
      ...node,
      position: {
        x: START_X + (layerById.get(node.id) ?? 0) * COL_GAP,
        y: yById.get(node.id) ?? node.position.y,
      },
    })),
    edges: graph.edges,
  };
}

let workflowIdCounter = 0;

export function nextWorkflowNodeId(prefix = "node"): string {
  workflowIdCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${workflowIdCounter.toString(36)}`;
}

export function serializeWorkflow(graph: WorkflowGraph): string {
  return JSON.stringify({
    version: 2,
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      typeId: node.typeId,
      ...(node.label ? { label: node.label } : {}),
      position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
      settings: node.settings,
      ...(node.disabled ? { disabled: true } : {}),
    })),
    edges: graph.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      sourceHandle: edge.sourceHandle,
      target: edge.target,
      targetHandle: edge.targetHandle,
    })),
  });
}

export type ParsedWorkflowResult =
  | { readonly ok: true; readonly graph: WorkflowGraph; readonly migratedFromLegacy?: boolean }
  | { readonly ok: false; readonly error: string };

/**
 * Parses either a v2 WorkflowGraph JSON or a legacy v1 linear `recipeJson` array
 * (automatically upgraded into a clean left-to-right node graph: Text Input -> ops -> Output).
 */
export function parseWorkflowJson(raw: unknown, initialText = ""): ParsedWorkflowResult {
  if (raw === undefined || raw === null || raw === "") {
    return {
      ok: true,
      graph: { version: 2, nodes: [], edges: [] },
    };
  }

  let parsed: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { ok: true, graph: { version: 2, nodes: [], edges: [] } };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: "Workflow JSON is not valid JSON. Check brackets, quotes, and commas." };
    }
  }

  // v2 WorkflowGraph
  if (
    parsed &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    Array.isArray((parsed as { nodes?: unknown }).nodes)
  ) {
    const record = parsed as { nodes: unknown[]; edges?: unknown[] };
    const nodes: WorkflowNodeRecord[] = [];
    const nodeIds = new Set<string>();

    for (let index = 0; index < record.nodes.length; index += 1) {
      const entry = record.nodes[index];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return { ok: false, error: `Node #${index + 1} must be an object.` };
      }
      const item = entry as Record<string, unknown>;
      if (typeof item.typeId !== "string" || !item.typeId.trim()) {
        return { ok: false, error: `Node #${index + 1} is missing a valid "typeId".` };
      }
      let id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `node-${index + 1}`;
      while (nodeIds.has(id)) id = `${id}-${index + 1}`;
      nodeIds.add(id);

      const posRaw = item.position as Record<string, unknown> | undefined;
      const x = typeof posRaw?.x === "number" && Number.isFinite(posRaw.x) ? posRaw.x : 64 + index * 300;
      const y = typeof posRaw?.y === "number" && Number.isFinite(posRaw.y) ? posRaw.y : 180;
      const settings =
        item.settings && typeof item.settings === "object" && !Array.isArray(item.settings)
          ? { ...(item.settings as Record<string, unknown>) }
          : {};

      nodes.push({
        id,
        typeId: item.typeId.trim(),
        ...(typeof item.label === "string" && item.label.trim() ? { label: item.label.trim() } : {}),
        position: { x, y },
        settings,
        ...(item.disabled === true ? { disabled: true } : {}),
      });
    }

    const edges: WorkflowEdgeRecord[] = [];
    const seenEdges = new Set<string>();
    const rawEdges = Array.isArray(record.edges) ? record.edges : [];
    for (let index = 0; index < rawEdges.length; index += 1) {
      const entry = rawEdges[index];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.source !== "string" || typeof item.target !== "string") continue;
      if (!nodeIds.has(item.source) || !nodeIds.has(item.target)) continue;
      const sourceHandle = typeof item.sourceHandle === "string" && item.sourceHandle ? item.sourceHandle : "out";
      const targetHandle = typeof item.targetHandle === "string" && item.targetHandle ? item.targetHandle : "in";
      const dedupeKey = `${item.source}:${sourceHandle}->${item.target}:${targetHandle}`;
      if (seenEdges.has(dedupeKey)) continue;
      seenEdges.add(dedupeKey);
      const id =
        typeof item.id === "string" && item.id.trim() ? item.id.trim() : `e-${item.source}-${item.target}-${index + 1}`;
      edges.push({ id, source: item.source, sourceHandle, target: item.target, targetHandle });
    }

    return { ok: true, graph: { version: 2, nodes, edges } };
  }

  // Fallback: legacy v1 linear recipeJson
  const legacy = parseRecipeJson(parsed);
  if (!legacy.ok) {
    return { ok: false, error: legacy.error };
  }

  if (legacy.steps.length === 0) {
    return { ok: true, graph: { version: 2, nodes: [], edges: [] }, migratedFromLegacy: true };
  }

  const nodes: WorkflowNodeRecord[] = [
    {
      id: "input-text",
      typeId: "input.text",
      position: { x: 64, y: 180 },
      settings: { text: initialText },
    },
  ];
  const edges: WorkflowEdgeRecord[] = [];
  let prevId = "input-text";

  legacy.steps.forEach((step, index) => {
    const nodeId = step.id || `op-${index + 1}`;
    nodes.push({
      id: nodeId,
      typeId: `data.${step.opId}`,
      position: { x: 64 + (index + 1) * 300, y: 180 },
      settings: { ...step.params },
      ...(step.disabled ? { disabled: true } : {}),
    });
    edges.push({
      id: `e-${prevId}-${nodeId}`,
      source: prevId,
      sourceHandle: "out",
      target: nodeId,
      targetHandle: "in",
    });
    prevId = nodeId;
  });

  const outputId = "output-main";
  nodes.push({
    id: outputId,
    typeId: "output.preview",
    position: { x: 64 + (legacy.steps.length + 1) * 300, y: 180 },
    settings: {},
  });
  edges.push({
    id: `e-${prevId}-${outputId}`,
    source: prevId,
    sourceHandle: "out",
    target: outputId,
    targetHandle: "in",
  });

  return { ok: true, graph: { version: 2, nodes, edges }, migratedFromLegacy: true };
}

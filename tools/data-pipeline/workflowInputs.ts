import { getNodeDefinition } from "./nodeCatalog.ts";
import type { WorkflowGraph, WorkflowNodeDefinition, WorkflowNodeRecord } from "../../lib/workflow/workflowTypes.ts";

export type MissingWorkflowInput =
  | {
      readonly kind: "files";
      readonly nodeId: string;
      readonly node: WorkflowNodeRecord;
      readonly definition: WorkflowNodeDefinition;
      readonly label: string;
      readonly accept?: string;
    }
  | {
      readonly kind: "text";
      readonly nodeId: string;
      readonly node: WorkflowNodeRecord;
      readonly definition: WorkflowNodeDefinition;
      readonly label: string;
    }
  | {
      readonly kind: "unconnected";
      readonly nodeId: string;
      readonly node: WorkflowNodeRecord;
      readonly definition: WorkflowNodeDefinition;
      readonly label: string;
    };

export function resolveFileInputAccept(node: WorkflowNodeRecord, fallbackAccept?: string): string | undefined {
  const kind = typeof node.settings.acceptKind === "string" ? node.settings.acceptKind : "all";
  if (kind === "image") return "image/*,.heic,.heif";
  if (kind === "pdf") return "application/pdf,.pdf";
  if (kind === "video") return "video/*,.mp4,.webm,.mov";
  if (kind === "audio") return "audio/*,.mp3,.wav,.ogg,.flac,.m4a";
  return fallbackAccept && fallbackAccept !== "*/*" ? fallbackAccept : undefined;
}

/**
 * Finds all enabled nodes in a workflow graph that are missing required inputs before execution:
 * - `input-files` nodes with 0 attached files
 * - `input-text` nodes with empty text (neither `node.settings.text` nor `fallbackText`)
 * - downstream nodes with at least one required input port and zero valid incoming edges
 */
export function findMissingWorkflowInputs(
  graph: WorkflowGraph,
  inputFilesByNode: Readonly<Record<string, readonly File[]>>,
  fallbackText?: string,
): MissingWorkflowInput[] {
  const nodeIds = new Set(graph.nodes.map((node) => node.id));
  const incomingCountByNode = new Map<string, number>();

  for (const edge of graph.edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    incomingCountByNode.set(edge.target, (incomingCountByNode.get(edge.target) ?? 0) + 1);
  }

  const trimmedFallback = typeof fallbackText === "string" ? fallbackText.trim() : "";
  const missing: MissingWorkflowInput[] = [];

  for (const node of graph.nodes) {
    if (node.disabled) continue;

    const definition = getNodeDefinition(node.typeId);
    if (!definition) continue;

    const label = node.label?.trim() || definition.name;

    if (definition.binding.kind === "input-files") {
      const attached = inputFilesByNode[node.id] ?? [];
      if (attached.length === 0) {
        missing.push({
          kind: "files",
          nodeId: node.id,
          node,
          definition,
          label,
          accept: resolveFileInputAccept(node, definition.binding.accept),
        });
      }
      continue;
    }

    if (definition.binding.kind === "input-text") {
      const rawText = typeof node.settings.text === "string" ? node.settings.text : "";
      if (!rawText.trim() && !trimmedFallback) {
        missing.push({
          kind: "text",
          nodeId: node.id,
          node,
          definition,
          label,
        });
      }
      continue;
    }

    const hasRequiredInput = definition.inputs.some((port) => !port.optional);
    if (hasRequiredInput && (incomingCountByNode.get(node.id) ?? 0) === 0) {
      missing.push({
        kind: "unconnected",
        nodeId: node.id,
        node,
        definition,
        label,
      });
    }
  }

  return missing;
}

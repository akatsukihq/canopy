/**
 * Main-thread execution host for JSON Visualizer. Validates JSON input and
 * returns structural metrics while `workspace.tsx` renders the interactive graph.
 */
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { buildJsonGraph, parseJsonWithLocation } from "./graph.ts";

const run: ToolRun = (ctx): ToolResult => {
  const source = ctx.input.text.trim();
  if (!source) {
    return {
      render: "none",
      verdict: { level: "warn", label: "Paste JSON to visualize its node graph." },
    };
  }

  const parsed = parseJsonWithLocation(source);
  if (!parsed.ok) {
    throw new ToolError(
      "invalid-json",
      `Invalid JSON at line ${parsed.line}, column ${parsed.column}: ${parsed.message}`,
      "Fix the syntax error highlighted in the editor.",
      { line: parsed.line, column: parsed.column },
    );
  }

  const layout = buildJsonGraph(parsed.value, new Set());
  const label = `${layout.totalNodes} ${layout.totalNodes === 1 ? "node" : "nodes"} · depth ${layout.maxDepth} · ${layout.totalKeys} ${layout.totalKeys === 1 ? "key" : "keys"}`;

  return {
    render: "json-tree",
    value: parsed.value,
    text: JSON.stringify(parsed.value, null, 2),
    downloadName: "data.json",
    stats: [
      { label: "Nodes", value: String(layout.totalNodes) },
      { label: "Depth", value: String(layout.maxDepth) },
      { label: "Keys", value: String(layout.totalKeys) },
    ],
    verdict: { level: "ok", label },
  };
};

export default run;

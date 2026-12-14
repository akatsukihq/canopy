import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { exportDiagramSvg, parseDiagramText } from "./model.ts";

interface FlowchartStudioSettings {
  readonly background?: string;
  readonly exportBackground?: string;
  readonly snapGrid?: boolean;
  readonly showMinimap?: boolean;
  readonly defaultRouting?: string;
}

export const run: ToolRun<FlowchartStudioSettings> = (ctx): ToolResult => {
  const parsed = parseDiagramText(ctx.input.text);
  if (!parsed.ok) {
    throw new ToolError(
      "invalid-diagram",
      parsed.error,
      "Import a valid diagram JSON file or select a starter template.",
    );
  }

  const bgSetting = ctx.settings.exportBackground;
  const background = bgSetting === "dots" || bgSetting === "transparent" ? bgSetting : "white";
  const rendered = exportDiagramSvg(parsed.doc, { background });

  const groupCount = parsed.doc.nodes.filter((node) => node.data.kind === "group").length;
  const nodeCount = parsed.doc.nodes.length - groupCount;

  return {
    render: "html",
    html: rendered.svg,
    downloadName: "diagram.svg",
    stats: [
      { label: "Nodes", value: String(nodeCount) },
      { label: "Edges", value: String(parsed.doc.edges.length) },
      { label: "Groups", value: String(groupCount) },
      { label: "Canvas", value: `${rendered.width} × ${rendered.height}` },
    ],
  };
};

export default run;

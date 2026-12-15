import type { ToolResult } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import { EXPORT_FORMATS, exportDesignSystem, getExportFormatMeta } from "./exporters.ts";
import { buildDesignSystem, parseDesignSystemSettings, type DesignSystemSettings } from "./scales.ts";

export const run: ToolRun<DesignSystemSettings> = ({ settings }): ToolResult => {
  const normalized = parseDesignSystemSettings(settings as unknown as Readonly<Record<string, unknown>>);
  const system = buildDesignSystem(normalized);
  const activeMeta = getExportFormatMeta(normalized.exportFormat);
  const code = exportDesignSystem(system, normalized.exportFormat);

  const artifacts = EXPORT_FORMATS.map((meta) => ({
    storage: "inline" as const,
    name: meta.fileName,
    mimeType: meta.mimeType,
    content: exportDesignSystem(system, meta.id),
  }));

  const shadeCount = system.palettes.reduce((total, palette) => total + palette.swatches.length, 0);

  return {
    render: "code",
    code,
    language: activeMeta.language,
    downloadName: activeMeta.fileName,
    artifacts,
    stats: [
      { label: "Color shades", value: `${shadeCount} (${system.palettes.length} ramps)` },
      { label: "Fluid type", value: `${system.typography.length} steps` },
      {
        label: "WCAG AA pairs",
        value: `${system.contrastMatrix.aaPassCount}/${system.contrastMatrix.totalPairs}`,
      },
      { label: "Spacing base", value: `${normalized.spacingBase}px · ${normalized.radiusStyle}` },
    ],
  };
};

export default run;

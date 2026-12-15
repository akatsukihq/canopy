import type { ToolResult } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import {
  parseStudioSettings,
  studioStateFromSettings,
  summarizeStudioState,
  type ScreenshotStudioSettings,
  type StudioState,
} from "./model.ts";

interface SerializedStudioPayload {
  readonly sourceWidth?: number;
  readonly sourceHeight?: number;
  readonly state?: Partial<StudioState>;
}

function parseOptionalPayload(text: string): SerializedStudioPayload | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as SerializedStudioPayload;
  } catch {
    return null;
  }
}

export const run: ToolRun<ScreenshotStudioSettings> = (ctx): ToolResult => {
  const settings = parseStudioSettings(ctx.settings as unknown as Readonly<Record<string, unknown>>);
  const baseState = studioStateFromSettings(settings);
  const payload = parseOptionalPayload(ctx.input.text);

  const mergedState: StudioState = payload?.state
    ? {
        ...baseState,
        ...payload.state,
        annotations: Array.isArray(payload.state.annotations) ? payload.state.annotations : baseState.annotations,
      }
    : baseState;

  const sourceWidth = typeof payload?.sourceWidth === "number" && payload.sourceWidth > 0 ? payload.sourceWidth : 1200;
  const sourceHeight =
    typeof payload?.sourceHeight === "number" && payload.sourceHeight > 0 ? payload.sourceHeight : 760;

  const summary = summarizeStudioState(mergedState, sourceWidth, sourceHeight);

  const redactionNote =
    summary.redactionCount > 0
      ? `${summary.redactionCount} pixel-destructive ${summary.redactionCount === 1 ? "redaction" : "redactions"} applied`
      : "No redactions";

  return {
    render: "key-value",
    verdict: {
      level: "ok",
      label: "Mockup configuration ready",
      detail: `${summary.frameLabel} on ${summary.backdropLabel} · Exports at ${summary.retinaWidth} × ${summary.retinaHeight} px (2x Retina PNG).`,
    },
    entries: [
      { label: "Frame style", value: summary.frameLabel },
      { label: "Backdrop", value: summary.backdropLabel },
      { label: "Aspect ratio", value: summary.aspectRatioLabel },
      { label: "Base canvas (1x)", value: `${summary.canvasWidth} × ${summary.canvasHeight} px` },
      { label: "Retina export (2x)", value: `${summary.retinaWidth} × ${summary.retinaHeight} px` },
      { label: "Annotations", value: `${summary.annotationCount} total (${redactionNote})` },
    ],
    stats: [
      { label: "Canvas (2x)", value: `${summary.retinaWidth} × ${summary.retinaHeight}` },
      { label: "Frame", value: summary.frameLabel },
      { label: "Annotations", value: String(summary.annotationCount) },
      { label: "Redactions", value: String(summary.redactionCount) },
    ],
    artifacts: [
      {
        storage: "inline",
        name: "screenshot-studio-config.json",
        mimeType: "application/json;charset=utf-8",
        content: JSON.stringify(
          {
            sourceWidth,
            sourceHeight,
            state: mergedState,
            summary,
          },
          null,
          2,
        ),
      },
    ],
  };
};

export default run;

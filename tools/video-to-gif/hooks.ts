import type { ToolValidate } from "../../lib/tool-framework/run.ts";
import { parseTimelineTimestamp } from "../../utils/mediaTimestamp.ts";

type Settings = {
  readonly startTime: string;
  readonly duration: number;
  readonly fps: string;
  readonly width: string;
};

export const validate: ToolValidate<Settings> = (settings) => {
  const startRaw = typeof settings.startTime === "string" ? settings.startTime.trim() : "";
  if (startRaw && parseTimelineTimestamp(startRaw) === null) {
    return {
      message: "Enter a valid start time such as 0, 2.5, or 00:05.",
      messageRef: { key: "readiness.invalidStartTime" },
    };
  }
  const duration = Number(settings.duration);
  if (!Number.isFinite(duration) || duration < 1 || duration > 30) {
    return {
      message: "Duration must be between 1 and 30 seconds.",
      messageRef: { key: "readiness.invalidDuration" },
    };
  }
  return null;
};

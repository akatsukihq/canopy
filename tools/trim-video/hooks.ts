import type { ToolValidate } from "../../lib/tool-framework/run.ts";
import { parseTimelineTimestamp } from "../../utils/mediaTimestamp.ts";

type Settings = {
  readonly startTime: string;
  readonly endTime: string;
  readonly mode: string;
};

export const validate: ToolValidate<Settings> = (settings) => {
  const start = parseTimelineTimestamp(typeof settings.startTime === "string" ? settings.startTime : "");
  if (start === null) {
    return {
      message: "Enter a valid start time in SS, MM:SS, or HH:MM:SS format.",
      messageRef: { key: "readiness.invalidStartTime" },
    };
  }
  const end = parseTimelineTimestamp(typeof settings.endTime === "string" ? settings.endTime : "");
  if (end === null) {
    return {
      message: "Enter a valid end time in SS, MM:SS, or HH:MM:SS format.",
      messageRef: { key: "readiness.invalidEndTime" },
    };
  }
  if (end <= start) {
    return {
      message: "End time must be after start time.",
      messageRef: { key: "readiness.endBeforeStart" },
    };
  }
  return null;
};

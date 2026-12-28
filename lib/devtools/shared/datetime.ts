// Date parsing and cron expression handling.
// Verbatim extraction from lib/devtools/format-json.ts (region 4).

import { ToolError } from "../../tool-framework/run.ts";
import { requireUtilityInput } from "./options.ts";

export function parseDate(input: string, label: string, endpoint: "date" | "start" | "end" = "date"): Date {
  requireUtilityInput(input, label, { key: "sharedDate.required", values: { endpoint } });
  let date: Date;
  if (/^-?\d+(?:\.\d+)?$/.test(input.trim())) {
    const number = Number(input);
    date = new Date(Math.abs(number) < 1e11 ? number * 1000 : number);
  } else date = new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new ToolError("invalid-date", `${label} is not a valid date or timestamp.`, undefined, {
      messageRef: { key: "sharedDate.invalid", values: { endpoint } },
    });
  }
  return date;
}

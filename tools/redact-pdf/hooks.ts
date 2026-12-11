/**
 * Pre-run hooks for `redact-pdf`. Pure, React-free, no heavy dependencies —
 * see `../compress-pdf/hooks.ts` for why hooks never live beside `run`.
 */

import type { ToolPagesInspected, ToolValidate } from "../../lib/tool-framework/run.ts";
import { parseRedactions, type RedactSettings } from "./plan.ts";

export const validate: ToolValidate<RedactSettings> = (settings) => {
  const boxes = parseRedactions(settings.redactions);
  if (boxes.length === 0) {
    return {
      message: "Draw at least one redaction box or run Find & Redact.",
      messageRef: { key: "readiness.noRedactions" },
    };
  }
  return null;
};

export const onPagesInspected: ToolPagesInspected<RedactSettings> = () => ({
  redactions: "[]",
});

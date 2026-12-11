/**
 * Pre-run hooks for Unlock PDF: pure, React-free, zero heavy dependencies.
 */

import type { ToolValidate } from "../../lib/tool-framework/run.ts";

export type UnlockPdfSettings = {
  readonly password: string;
};

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

export const validate: ToolValidate<UnlockPdfSettings> = (settings) => {
  const password = settings.password ?? "";
  if (CONTROL_CHAR_PATTERN.test(password)) {
    return {
      message: "Passwords cannot contain line breaks or control characters.",
      messageRef: { key: "readiness.controlChars" },
    };
  }
  return null;
};

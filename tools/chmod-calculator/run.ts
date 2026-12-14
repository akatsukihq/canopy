import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import {
  DEFAULT_CHMOD_OCTAL,
  describeRole,
  describeSpecialBits,
  formatOctal,
  formatSymbolic,
  formatSymbolicClause,
  getSecurityNotice,
  parseChmodMode,
  roleToDigit,
  specialToDigit,
} from "./mode.ts";

type Settings = Record<string, never>;

export const run: ToolRun<Settings> = (ctx): ToolResult => {
  const raw = ctx.input.text.trim() || DEFAULT_CHMOD_OCTAL;
  const bits = parseChmodMode(raw);

  if (!bits) {
    throw new ToolError(
      "invalid-chmod-mode",
      `"${raw}" is not a valid octal or symbolic chmod permission.`,
      "Enter a 3- or 4-digit octal value (such as 755, 0644, or 4755) or a 9/10-character symbolic string (such as rwxr-xr-x or -rw-r--r--).",
    );
  }

  const octal = formatOctal(bits);
  const octal4 = formatOctal(bits, true);
  const symbolic = formatSymbolic(bits, false);
  const symbolicFull = formatSymbolic(bits, true);
  const clause = formatSymbolicClause(bits);
  const specialNotes = describeSpecialBits(bits.special);
  const security = getSecurityNotice(bits);

  const singleCmd = `chmod ${octal} <path>`;
  const recursiveCmd = `chmod -R ${octal} <dir>`;
  const symbolicCmd = `chmod ${clause} <path>`;

  const summaryText = [
    `Octal: ${octal} (4-digit: ${octal4})`,
    `Symbolic: ${symbolicFull} (${symbolic})`,
    "",
    `Command (file/path): ${singleCmd}`,
    `Command (recursive): ${recursiveCmd}`,
    `Command (symbolic):  ${symbolicCmd}`,
    "",
    `Owner (${roleToDigit(bits.owner)}):  ${describeRole(bits.owner)}`,
    `Group (${roleToDigit(bits.group)}):  ${describeRole(bits.group)}`,
    `Public (${roleToDigit(bits.public)}): ${describeRole(bits.public)}`,
    ...(specialNotes.length > 0 ? ["", ...specialNotes] : []),
  ].join("\n");

  return {
    render: "text",
    text: summaryText,
    downloadName: `chmod-${octal}.txt`,
    stats: [
      { label: "Octal", value: octal },
      { label: "4-Digit Octal", value: octal4 },
      { label: "Symbolic", value: symbolicFull },
      { label: "Special Bits", value: String(specialToDigit(bits.special)) },
    ],
    verdict: {
      level: security.level,
      label: security.label,
      detail: security.detail,
    },
    sections: [
      {
        title: "Commands",
        body: {
          render: "list",
          items: [singleCmd, recursiveCmd, symbolicCmd],
          labels: ["Apply to a file or directory", "Apply recursively to a directory", "Symbolic chmod syntax"],
        },
      },
      {
        title: "Permission breakdown",
        body: {
          render: "table",
          columns: ["Role", "Octal", "Symbolic", "Access"],
          rows: [
            ["Owner (u)", String(roleToDigit(bits.owner)), symbolic.slice(0, 3), describeRole(bits.owner)],
            ["Group (g)", String(roleToDigit(bits.group)), symbolic.slice(3, 6), describeRole(bits.group)],
            ["Public (o)", String(roleToDigit(bits.public)), symbolic.slice(6, 9), describeRole(bits.public)],
          ],
        },
      },
    ],
  };
};

export default run;

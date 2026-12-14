import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { parseSelectedStacks, STACK_BY_ID } from "./templates.ts";

type Settings = {
  readonly stacks: string;
  readonly customRules: string;
  readonly deduplicate: boolean;
  readonly includeHeader: boolean;
};

export const run: ToolRun<Settings> = (ctx): ToolResult => {
  const selectedIds = parseSelectedStacks(ctx.settings.stacks);
  const customLines = ctx.settings.customRules
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (selectedIds.length === 0 && customLines.length === 0) {
    throw new ToolError(
      "no-stacks-selected",
      "Select at least one stack or add custom ignore rules.",
      "Pick templates like Node.js, Python, macOS, or VS Code on the left.",
    );
  }

  const deduplicate = Boolean(ctx.settings.deduplicate);
  const includeHeader = Boolean(ctx.settings.includeHeader);
  const seenRules = new Set<string>();
  const blocks: string[] = [];
  let activeRuleCount = 0;
  let duplicatesRemoved = 0;

  for (const id of selectedIds) {
    const stack = STACK_BY_ID.get(id);
    if (!stack) continue;

    const kept: string[] = [];
    for (const rule of stack.rules) {
      if (deduplicate && seenRules.has(rule)) {
        duplicatesRemoved += 1;
        continue;
      }
      seenRules.add(rule);
      kept.push(rule);
      activeRuleCount += 1;
    }

    if (kept.length === 0) continue;
    if (includeHeader) {
      blocks.push(`# === ${stack.label} ===\n${kept.join("\n")}`);
    } else {
      blocks.push(kept.join("\n"));
    }
  }

  if (customLines.length > 0) {
    const keptCustom: string[] = [];
    for (const line of customLines) {
      const isComment = line.startsWith("#");
      if (!isComment && deduplicate && seenRules.has(line)) {
        duplicatesRemoved += 1;
        continue;
      }
      if (!isComment) {
        seenRules.add(line);
        activeRuleCount += 1;
      }
      keptCustom.push(line);
    }

    if (keptCustom.length > 0) {
      if (includeHeader) {
        blocks.push(`# === Custom Rules ===\n${keptCustom.join("\n")}`);
      } else {
        blocks.push(keptCustom.join("\n"));
      }
    }
  }

  const output = `${blocks.join("\n\n")}\n`;

  return {
    render: "code",
    code: output,
    language: "bash",
    downloadName: ".gitignore",
    stats: [
      { label: "Stacks", value: String(selectedIds.length) },
      { label: "Rules", value: String(activeRuleCount) },
      { label: "Deduplicated", value: String(duplicatesRemoved) },
    ],
    artifacts: [
      {
        storage: "inline",
        content: output,
        mimeType: "text/plain;charset=utf-8",
        name: ".gitignore",
      },
    ],
  };
};

export default run;

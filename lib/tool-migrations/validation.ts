import type { Locale } from "../i18n/config.ts";
import { getPaperworkToolMessages } from "../paperwork/toolMessages.ts";
import { limitViolations, type SystemLimits } from "../tool-framework/limits.ts";
import type { ToolSpec } from "../tool-framework/spec.ts";
import { parseToolSpec } from "../tool-framework/specSchema.ts";
import {
  escapeToolText,
  extractToolMessages,
  overlayEnglishLists,
  validateToolTranslation,
  type ToolTranslations,
} from "../tool-framework/translations.ts";
import type { ToolMigrationApp } from "./schema.ts";

export type ManagedToolRecord = {
  tool_id: string;
  app: ToolMigrationApp;
  slug: string | null;
  icon: unknown;
  name: string;
  description: string;
  sort_order: number;
  translations: ToolTranslations;
  spec: Record<string, unknown> | null;
  spec_draft: Record<string, unknown> | null;
  enabled: boolean;
  archived: boolean;
};

export function definitionKeyOfToolId(toolId: string): string | null {
  const parts = toolId.split(".");
  return parts.length === 2 && parts[1] ? parts[1] : null;
}

export function parseStoredSpec(value: unknown): ToolSpec | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const parsed = parseToolSpec(value);
  return parsed.ok ? parsed.spec : null;
}

export function validateSpecForTool(
  value: unknown,
  tool: Pick<ManagedToolRecord, "tool_id" | "app">,
  systemLimits: SystemLimits,
): ToolSpec {
  const parsed = parseToolSpec(value);
  if (!parsed.ok) {
    throw new Error(`Invalid spec for ${tool.tool_id}:\n  - ${parsed.issues.join("\n  - ")}`);
  }
  const issues = [
    ...(parsed.spec.toolId === tool.tool_id ? [] : [`toolId: must be "${tool.tool_id}"`]),
    ...(parsed.spec.app === tool.app ? [] : [`app: must be "${tool.app}"`]),
    ...limitViolations(parsed.spec, systemLimits),
  ];
  if (issues.length > 0) {
    throw new Error(`Spec validation failed for ${tool.tool_id}:\n  - ${issues.join("\n  - ")}`);
  }
  return parsed.spec;
}

export function deriveEnglishSource(
  spec: ToolSpec | null,
  tool: Pick<ManagedToolRecord, "tool_id" | "app" | "name" | "description" | "translations">,
): Record<string, string> {
  if (!spec) {
    return {
      name: escapeToolText(tool.name),
      description: escapeToolText(tool.description),
      ...(tool.app === "paperwork"
        ? getPaperworkToolMessages(definitionKeyOfToolId(tool.tool_id) ?? tool.tool_id)
        : {}),
    };
  }
  return extractToolMessages(
    overlayEnglishLists({ ...spec, name: tool.name, description: tool.description }, tool.translations?.en?.messages),
  );
}

function replaceEnglishMessages(translations: ToolTranslations, messages: Record<string, string>): ToolTranslations {
  const previous = translations.en?.messages ?? {};
  const changed = JSON.stringify(Object.entries(previous).sort()) !== JSON.stringify(Object.entries(messages).sort());
  return Object.fromEntries([
    ...Object.entries(translations)
      .filter(([locale]) => locale !== "en")
      .map(([locale, entry]) => [locale, changed ? { ...entry, status: "draft" as const } : entry]),
    ["en", { status: translations.en?.status ?? "published", messages }],
  ]) as ToolTranslations;
}

export function syncEnglishTranslations(
  translations: ToolTranslations,
  before: Record<string, string>,
  after: Record<string, string>,
): ToolTranslations {
  const messages = { ...translations.en?.messages };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[key] === after[key]) continue;
    if (after[key] === undefined) delete messages[key];
    else messages[key] = after[key];
  }
  return replaceEnglishMessages(translations, messages);
}

/**
 * Validates every touched locale in `translations` using `validateToolTranslation`,
 * enforcing English completeness when `enabled` or `"en"` is published.
 */
export function validateTranslationsForTool(
  toolId: string,
  translations: ToolTranslations,
  requiredEnglish: Record<string, string>,
  touchedLocales: readonly Locale[],
  options: { enabled: boolean },
): void {
  const english = translations.en;
  if (options.enabled && english?.status !== "published") {
    throw new Error(`Invalid translations for ${toolId}: English ("en") must remain published while enabled.`);
  }

  const checkEnglish = touchedLocales.includes("en") || options.enabled;
  if (checkEnglish && english) {
    const publish = english.status === "published" || options.enabled;
    const issues = validateToolTranslation("en", english.messages, requiredEnglish, { publish });
    if (issues.length > 0) {
      throw new Error(
        `Invalid "en" translations for ${toolId}:\n  - ${issues.map((i) => `${i.key}: ${i.message}`).join("\n  - ")}`,
      );
    }
  }

  const referenceEnglish = english?.messages ?? requiredEnglish;
  for (const locale of touchedLocales) {
    if (locale === "en") continue;
    const entry = translations[locale];
    if (!entry) continue;
    const issues = validateToolTranslation(locale, entry.messages, referenceEnglish, {
      publish: entry.status === "published",
    });
    if (issues.length > 0) {
      throw new Error(
        `Invalid "${locale}" translations for ${toolId}:\n  - ${issues.map((i) => `${i.key}: ${i.message}`).join("\n  - ")}`,
      );
    }
  }
}

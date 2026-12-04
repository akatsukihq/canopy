import type { Locale } from "../i18n/config.ts";
import type { ToolTranslations } from "../tool-framework/translations.ts";
import type {
  DeleteTranslationsOp,
  ReplaceTranslationsOp,
  UpdateSpecDraftOp,
  UpdateSpecOp,
  UpdateTranslationsOp,
} from "./schema.ts";

const UNSAFE_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePath(path: string): string[] {
  const segments = path.split(".");
  if (segments.length === 0 || segments.some((part) => !part || UNSAFE_SEGMENTS.has(part))) {
    throw new Error(`Invalid patch path: "${path}".`);
  }
  return segments;
}

function setAtPath(root: Record<string, unknown>, path: string, value: unknown): void {
  const segments = parsePath(path);
  let cursor: Record<string, unknown> = root;
  for (const segment of segments.slice(0, -1)) {
    const existing = Object.hasOwn(cursor, segment) ? cursor[segment] : undefined;
    if (existing === undefined) {
      cursor[segment] = {};
    } else if (!isPlainObject(existing)) {
      throw new Error(`Cannot traverse path "${path}": "${segment}" is not an object.`);
    }
    cursor = cursor[segment] as Record<string, unknown>;
  }
  const leaf = segments[segments.length - 1]!;
  cursor[leaf] = structuredClone(value);
}

function deleteAtPath(root: Record<string, unknown>, path: string): void {
  const segments = parsePath(path);
  let cursor: Record<string, unknown> = root;
  for (const segment of segments.slice(0, -1)) {
    if (!Object.hasOwn(cursor, segment)) return;
    const next = cursor[segment];
    if (!isPlainObject(next)) {
      throw new Error(`Cannot remove path "${path}": "${segment}" is not an object.`);
    }
    cursor = next;
  }
  const leaf = segments[segments.length - 1]!;
  delete cursor[leaf];
}

/**
 * Reorders `settings.fields` in place to preserve UI render order on the `json` column.
 * `afterKey === null` or `""` moves `fieldKey` to the start; otherwise immediately after `afterKey`.
 */
function applyFieldOrder(
  spec: Record<string, unknown>,
  insertFieldAfter: Record<string, string | null>,
): void {
  const settings = spec.settings;
  if (!isPlainObject(settings) || !isPlainObject(settings.fields)) {
    throw new Error("Cannot apply insertFieldAfter: spec.settings.fields must be an object.");
  }
  const fields = settings.fields;
  const order = Object.keys(fields);

  for (const [fieldKey, afterKey] of Object.entries(insertFieldAfter)) {
    if (!Object.hasOwn(fields, fieldKey)) {
      throw new Error(`insertFieldAfter: field "${fieldKey}" does not exist in spec.settings.fields.`);
    }
    if (afterKey === fieldKey) {
      throw new Error(`insertFieldAfter: field "${fieldKey}" cannot be placed after itself.`);
    }
    const currentIndex = order.indexOf(fieldKey);
    order.splice(currentIndex, 1);

    if (afterKey === null || afterKey === "") {
      order.unshift(fieldKey);
      continue;
    }
    const anchorIndex = order.indexOf(afterKey);
    if (anchorIndex === -1) {
      throw new Error(`insertFieldAfter: anchor field "${afterKey}" does not exist in spec.settings.fields.`);
    }
    order.splice(anchorIndex + 1, 0, fieldKey);
  }

  const reordered: Record<string, unknown> = {};
  for (const key of order) {
    reordered[key] = fields[key];
  }
  settings.fields = reordered;
}

/**
 * Applies a partial `spec` or `spec_draft` patch while preserving object key order.
 */
export function applySpecPatch(
  current: Record<string, unknown>,
  patch: Pick<UpdateSpecOp | UpdateSpecDraftOp, "set" | "remove" | "insertFieldAfter">,
): Record<string, unknown> {
  const next = structuredClone(current);
  if (patch.remove) {
    for (const path of patch.remove) {
      deleteAtPath(next, path);
    }
  }
  if (patch.set) {
    for (const [path, value] of Object.entries(patch.set)) {
      setAtPath(next, path, value);
    }
  }
  if (patch.insertFieldAfter) {
    applyFieldOrder(next, patch.insertFieldAfter);
  }
  return next;
}

export function applyTranslationsUpdate(
  current: ToolTranslations,
  data: UpdateTranslationsOp["data"],
): { next: ToolTranslations; touchedLocales: Locale[] } {
  const next: ToolTranslations = structuredClone(current);
  const touchedLocales: Locale[] = [];

  for (const [rawLocale, patch] of Object.entries(data)) {
    if (!patch) continue;
    const locale = rawLocale as Locale;
    touchedLocales.push(locale);
    const existing = next[locale];
    const messages: Record<string, string> = { ...(existing?.messages ?? {}) };

    if (patch.remove) {
      for (const key of patch.remove) {
        delete messages[key];
      }
    }
    if (patch.messages) {
      for (const [key, value] of Object.entries(patch.messages)) {
        messages[key] = value;
      }
    }

    const status = patch.status ?? existing?.status ?? (locale === "en" ? "published" : "draft");
    next[locale] = { status, messages };
  }

  return { next, touchedLocales };
}

export function applyTranslationsReplace(
  current: ToolTranslations,
  data: ReplaceTranslationsOp["data"],
): { next: ToolTranslations; touchedLocales: Locale[] } {
  const next: ToolTranslations = structuredClone(current);
  const touchedLocales: Locale[] = [];

  for (const [rawLocale, entry] of Object.entries(data)) {
    if (!entry) continue;
    const locale = rawLocale as Locale;
    touchedLocales.push(locale);
    next[locale] = {
      status: entry.status,
      messages: { ...entry.messages },
    };
  }

  return { next, touchedLocales };
}

export function applyTranslationsDelete(
  current: ToolTranslations,
  targetLocales: DeleteTranslationsOp["locales"],
  options: { enabled: boolean },
): { next: ToolTranslations; deletedLocales: Locale[] } {
  if (options.enabled && targetLocales.includes("en")) {
    throw new Error('Cannot delete "en" translations while the tool is enabled.');
  }
  const next: ToolTranslations = structuredClone(current);
  const deletedLocales: Locale[] = [];
  for (const locale of targetLocales) {
    if (Object.hasOwn(next, locale)) {
      delete next[locale];
      deletedLocales.push(locale);
    }
  }
  return { next, deletedLocales };
}

function normalizeComparable(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  return value;
}

/**
 * Evaluates a `when` guard object against the current database row (direct SQL column keys).
 */
export function matchesWhen(
  row: Record<string, unknown>,
  when: Record<string, unknown> | undefined,
): boolean {
  if (!when) return true;
  for (const [key, expected] of Object.entries(when)) {
    const actual = normalizeComparable(row[key]);
    const normalizedExpected = normalizeComparable(expected);
    if (actual === normalizedExpected) continue;
    if (
      actual !== null &&
      normalizedExpected !== null &&
      typeof actual === "object" &&
      typeof normalizedExpected === "object" &&
      JSON.stringify(actual) === JSON.stringify(normalizedExpected)
    ) {
      continue;
    }
    return false;
  }
  return true;
}

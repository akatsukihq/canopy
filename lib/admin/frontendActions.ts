import { z } from "zod";

export const ADMIN_CLIENT_TOOL_NAMES = ["ui_navigate", "ui_getScreenState", "ui_setFields", "ui_unsetFields"] as const;

export const MAX_SCREEN_STATE_BYTES = 24 * 1024;
export const MAX_SCREEN_FORMS = 8;

export const uiNavigateInputSchema = z.object({
  path: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .describe(
      "Target internal /admin path starting with '/admin', including optional query string (e.g. '/admin/agents/tools/new?connection=<id>').",
    ),
});

export const uiGetScreenStateInputSchema = z.object({});

export const uiSetFieldsInputSchema = z.object({
  fieldsJson: z
    .string()
    .min(2)
    .max(65_536)
    .describe(
      'JSON-encoded object mapping field names from ui_getScreenState to their new non-secret values (e.g. \'{"name":"SerpAPI Google Search","method":"GET"}\').',
    ),
  activeTab: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe("Optional editor tab name to switch to (from ui_getScreenState options.tabs)."),
  screenId: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .optional()
    .describe("Optional screen id from ui_getScreenState when multiple forms are mounted."),
});

export const uiUnsetFieldsInputSchema = z.object({
  fields: z
    .array(z.string().trim().min(1).max(80))
    .max(40)
    .optional()
    .describe("Field names to clear/reset back to their saved or default empty values."),
  discardAll: z
    .boolean()
    .optional()
    .describe("Set true to discard all unsaved changes on the active form back to its last saved state."),
  screenId: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .optional()
    .describe("Optional screen id from ui_getScreenState when multiple forms are mounted."),
});

/** Concise descriptor for one editable field returned by `ui_getScreenState`. */
export type ScreenFieldSpec = {
  type: "string" | "number" | "boolean" | "array" | "object";
  description: string;
  enum?: readonly string[];
  required?: boolean;
  items?: string;
};

export type ScreenFormSnapshot = {
  id: string;
  description: string;
  canEdit: boolean;
  dirty: boolean;
  activeTab?: string;
  form: Record<string, unknown>;
  fields: Record<string, ScreenFieldSpec>;
  options?: Record<string, unknown>;
  errors?: Record<string, string>;
  meta?: Record<string, unknown>;
  supportsDiscard?: boolean;
};

const utf8Encoder = new TextEncoder();

function byteLength(value: string): number {
  return utf8Encoder.encode(value).byteLength;
}

const MAX_FORM_STRING_CHARS = 2_000;

function truncateFormStrings(value: unknown): unknown {
  if (typeof value === "string") {
    return value.length > MAX_FORM_STRING_CHARS ? `${value.slice(0, MAX_FORM_STRING_CHARS)}... [truncated]` : value;
  }
  if (Array.isArray(value)) {
    return value.map(truncateFormStrings);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = truncateFormStrings(item);
    }
    return out;
  }
  return value;
}

function omitSnapshotKeys(snapshot: ScreenFormSnapshot, keys: readonly ("options" | "meta")[]): ScreenFormSnapshot {
  const copy = { ...snapshot };
  for (const key of keys) delete copy[key];
  return copy;
}

/** Bounds serialized screen snapshots to a safe UTF-8 byte budget for tool responses. */
export function boundScreenSnapshots(
  screens: readonly ScreenFormSnapshot[],
  maxBytes: number = MAX_SCREEN_STATE_BYTES,
): ScreenFormSnapshot[] {
  const result: ScreenFormSnapshot[] = [];
  let usedBytes = 2; // "[]"

  const tryPush = (candidate: ScreenFormSnapshot, preSerialized?: string): boolean => {
    const serialized = preSerialized ?? JSON.stringify(candidate);
    const entryBytes = byteLength(serialized) + (result.length > 0 ? 1 : 0);
    if (usedBytes + entryBytes <= maxBytes) {
      result.push(candidate);
      usedBytes += entryBytes;
      return true;
    }
    return false;
  };

  for (const screen of screens) {
    if (result.length >= MAX_SCREEN_FORMS) break;

    let serialized: string;
    try {
      serialized = JSON.stringify(screen);
    } catch {
      continue;
    }

    if (tryPush(screen, serialized)) continue;

    // 1. Truncate oversized string values inside form while preserving field structure, options, and meta.
    const withTruncatedStrings: ScreenFormSnapshot = {
      ...screen,
      form: truncateFormStrings(screen.form) as Record<string, unknown>,
    };
    const candidates: ScreenFormSnapshot[] = [withTruncatedStrings];
    if (screen.options !== undefined) {
      candidates.push(omitSnapshotKeys(withTruncatedStrings, ["options"]));
    }
    if (screen.meta !== undefined) {
      candidates.push(omitSnapshotKeys(withTruncatedStrings, ["options", "meta"]));
    }

    // 2. If still over budget (e.g. huge non-string arrays/objects), collapse form before dropping options/meta.
    const withCompactForm: ScreenFormSnapshot = { ...screen, form: { _truncated: true } };
    candidates.push(withCompactForm);
    if (screen.options !== undefined) {
      candidates.push(omitSnapshotKeys(withCompactForm, ["options"]));
    }
    if (screen.meta !== undefined) {
      candidates.push(omitSnapshotKeys(withCompactForm, ["options", "meta"]));
    }

    if (!candidates.some((candidate) => tryPush(candidate))) {
      break;
    }
  }

  return result;
}

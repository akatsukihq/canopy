import { z } from "zod";
import type { ToolSavePayload, ToolSaveReportReason, ToolSaveVisibility } from "@/db/schema";
import { parseColor } from "../devtools/shared/color.ts";
import { familyForApp } from "../tool-framework/categories.ts";
import type { FieldSpec } from "../tool-framework/settings.ts";
import type { ToolSpec } from "../tool-framework/spec.ts";
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_REPORT_NOTE_LENGTH,
  MAX_SAVE_PAYLOAD_BYTES,
  MAX_TAG_LENGTH,
  MAX_TAGS,
  MAX_TITLE_LENGTH,
  TAG_PATTERN,
} from "./constants.ts";

const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function isToolSaveEligible(spec: Pick<ToolSpec, "app" | "input">): boolean {
  if (!familyForApp(spec.app).saveEligible) return false;
  if (spec.input.kind === "files") return false;
  if (spec.input.kind === "fields" && spec.input.fields.some((field) => field.secret)) return false;
  return true;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return (
    (prototype === null || prototype === Object.prototype) &&
    Reflect.ownKeys(value).every(
      (key) =>
        typeof key === "string" && !RESERVED_KEYS.has(key) && "value" in Object.getOwnPropertyDescriptor(value, key)!,
    )
  );
}

function hasOnlyKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(record).every((key) => keys.includes(key));
}

function validSetting(field: FieldSpec, value: unknown): boolean {
  switch (field.kind) {
    case "text":
      return typeof value === "string" && value.length <= (field.maxLength ?? MAX_SAVE_PAYLOAD_BYTES);
    case "textarea":
      return typeof value === "string" && value.length <= MAX_SAVE_PAYLOAD_BYTES;
    case "color":
      if (typeof value !== "string" || value.length > 256) return false;
      if (value.trim().toLowerCase() === "transparent" && !field.allowTransparent) return false;
      try {
        parseColor(value);
        return true;
      } catch {
        return false;
      }
    case "rows":
      if (
        !Array.isArray(value) ||
        Object.getPrototypeOf(value) !== Array.prototype ||
        value.length > 1000 ||
        Reflect.ownKeys(value).length !== value.length + 1
      ) {
        return false;
      }
      for (let index = 0; index < value.length; index++) {
        const row: unknown = Object.getOwnPropertyDescriptor(value, index)?.value;
        if (
          !isPlainRecord(row) ||
          !hasOnlyKeys(row, ["key", "value"]) ||
          typeof row.key !== "string" ||
          typeof row.value !== "string"
        ) {
          return false;
        }
      }
      return true;
    case "toggle":
      return typeof value === "boolean";
    case "select":
      return typeof value === "string" && field.choices.some((choice) => choice.value === value);
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return false;
      if (field.min !== undefined && value < field.min) return false;
      if (field.max !== undefined && value > field.max) return false;
      if (field.step !== undefined) {
        const steps = (value - (field.min ?? 0)) / field.step;
        if (!Number.isFinite(steps) || Math.abs(steps - Math.round(steps)) > 1e-8) return false;
      }
      return true;
    }
    default:
      return false;
  }
}

export function normalizeTags(raw: unknown): { tags: string[] } | { error: string } {
  if (raw === undefined || raw === null) return { tags: [] };
  if (!Array.isArray(raw)) return { error: "Tags must be a list of strings." };
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") return { error: "Each tag must be text." };
    const cleaned = item.trim().replace(/^#+/, "").toLowerCase();
    if (!cleaned) continue;
    if (cleaned.length > MAX_TAG_LENGTH || !TAG_PATTERN.test(cleaned)) {
      return {
        error: `Tags must be 1–${MAX_TAG_LENGTH} characters using letters, numbers, dots, underscores, plus, or hyphens.`,
      };
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      normalized.push(cleaned);
    }
  }
  if (normalized.length > MAX_TAGS) {
    return { error: `You can add up to ${MAX_TAGS} tags.` };
  }
  return { tags: normalized };
}

export type PayloadValidationResult =
  | { payload: ToolSavePayload; byteSize: number }
  | { error: string; code: "unsupported-tool" | "invalid-payload" | "payload-too-large" };

export function validateSavePayload(spec: ToolSpec, raw: unknown): PayloadValidationResult {
  if (!isToolSaveEligible(spec)) {
    return { code: "unsupported-tool", error: "This tool does not support saving snapshots." };
  }
  if (!isPlainRecord(raw)) {
    return { code: "invalid-payload", error: "Save payload must be a JSON object." };
  }
  const allowedTop = ["v", "input", "settings"];
  if (!hasOnlyKeys(raw, allowedTop) || !isPlainRecord(raw.input)) {
    return { code: "invalid-payload", error: "Save payload contains invalid fields." };
  }
  if (raw.v !== undefined && raw.v !== 1) {
    return { code: "invalid-payload", error: "Unsupported save payload version." };
  }
  if (!hasOnlyKeys(raw.input, ["text", "secondary"]) || typeof raw.input.text !== "string") {
    return { code: "invalid-payload", error: "Save input must contain text." };
  }
  const secondaryAllowed =
    spec.input.kind === "text"
      ? Boolean(spec.input.secondary) || spec.toolId.endsWith("-compiler")
      : spec.input.kind === "fields" && spec.input.fields.some((field) => field.channel === "secondary");
  if (Object.hasOwn(raw.input, "secondary") && raw.input.secondary !== undefined) {
    if (typeof raw.input.secondary !== "string") {
      return { code: "invalid-payload", error: "Secondary input must be text." };
    }
    if (!secondaryAllowed && raw.input.secondary !== "") {
      return { code: "invalid-payload", error: "This tool does not accept secondary input." };
    }
  }
  if (spec.input.kind === "none" && raw.input.text !== "") {
    return { code: "invalid-payload", error: "This tool does not accept text input." };
  }
  if (
    spec.input.kind === "text" &&
    spec.input.maxLength !== undefined &&
    raw.input.text.length > spec.input.maxLength
  ) {
    return { code: "invalid-payload", error: "Input exceeds the tool's maximum length." };
  }
  if (spec.input.kind === "fields") {
    for (const field of spec.input.fields) {
      const value = field.channel === "text" ? raw.input.text : raw.input.secondary;
      if (typeof value === "string" && field.maxLength !== undefined && value.length > field.maxLength) {
        return { code: "invalid-payload", error: `${field.label} exceeds its maximum length.` };
      }
    }
  }

  const rawSettings = raw.settings === undefined ? {} : raw.settings;
  if (!isPlainRecord(rawSettings)) {
    return { code: "invalid-payload", error: "Tool settings must be an object." };
  }
  const allowedSettingKeys = Object.keys(spec.settings.fields);
  if (!hasOnlyKeys(rawSettings, allowedSettingKeys)) {
    return { code: "invalid-payload", error: "Tool settings contain an unknown option." };
  }
  const normalizedSettings: Record<string, unknown> = {};
  for (const key of allowedSettingKeys) {
    if (RESERVED_KEYS.has(key)) continue;
    const field = spec.settings.fields[key];
    const value = Object.hasOwn(rawSettings, key) ? rawSettings[key] : field.default;
    if (!validSetting(field, value)) {
      return { code: "invalid-payload", error: `Invalid setting value for "${key}".` };
    }
    normalizedSettings[key] = value;
  }

  const payload: ToolSavePayload = {
    v: 1,
    input: {
      text: raw.input.text,
      ...(typeof raw.input.secondary === "string" && raw.input.secondary.length > 0
        ? { secondary: raw.input.secondary }
        : {}),
    },
    settings: normalizedSettings,
  };

  const byteSize = new TextEncoder().encode(JSON.stringify(payload)).byteLength;
  if (byteSize < 1 || byteSize > MAX_SAVE_PAYLOAD_BYTES) {
    return {
      code: "payload-too-large",
      error: `Saved content must be ${Math.floor(MAX_SAVE_PAYLOAD_BYTES / 1024)} KB or smaller.`,
    };
  }

  return { payload, byteSize };
}

export const visibilitySchema: z.ZodType<ToolSaveVisibility> = z.enum(["public", "unlisted", "private"]);
export const reportReasonSchema: z.ZodType<ToolSaveReportReason> = z.enum([
  "spam",
  "phishing",
  "malware",
  "illegal",
  "other",
]);

export const titleSchema = z
  .string()
  .trim()
  .min(1, "Title is required.")
  .max(MAX_TITLE_LENGTH, `Title must be ${MAX_TITLE_LENGTH} characters or fewer.`);

export const descriptionSchema = z
  .string()
  .trim()
  .max(MAX_DESCRIPTION_LENGTH, `Description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.`);

export const createSaveBodySchema = z.object({
  toolId: z.string().trim().min(1).max(120),
  title: titleSchema,
  description: descriptionSchema.optional().default(""),
  tags: z.array(z.string()).optional().default([]),
  visibility: visibilitySchema.default("public"),
  payload: z.unknown(),
  turnstileToken: z.string().trim().max(4096).optional(),
});

export const updateSaveBodySchema = z
  .object({
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    tags: z.array(z.string()).optional(),
    visibility: visibilitySchema.optional(),
    payload: z.unknown().optional(),
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.description !== undefined ||
      value.tags !== undefined ||
      value.visibility !== undefined ||
      value.payload !== undefined,
    { message: "Provide at least one field to update." },
  );

export const reportSaveBodySchema = z.object({
  reason: reportReasonSchema,
  note: z
    .string()
    .trim()
    .max(MAX_REPORT_NOTE_LENGTH, `Note must be ${MAX_REPORT_NOTE_LENGTH} characters or fewer.`)
    .optional()
    .default(""),
});

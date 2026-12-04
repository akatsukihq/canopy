import { z } from "zod";

import { locales, type Locale } from "../i18n/config.ts";
import { mediaRef } from "../media/index.ts";
import { TOOL_SLUG_PATTERN } from "../tool-catalog/index.ts";

export const TOOL_APPS = ["paperwork", "devtools", "media"] as const;
export type ToolMigrationApp = (typeof TOOL_APPS)[number];

const TOOL_ID_PATTERN = /^(paperwork|devtools|media)\.[a-z0-9]+(?:-[a-z0-9]+)*$/;
const localeEnum = z.enum(locales);
const translationStatusEnum = z.enum(["draft", "published"]);
const slugSchema = z.string().regex(TOOL_SLUG_PATTERN, "Slug must be lowercase kebab-case.");
const jsonObjectSchema = z.record(z.string(), z.unknown());
const messageMapSchema = z.record(z.string().min(1), z.string());
const nonEmptyPathListSchema = z.array(z.string().min(1)).min(1);

function nonEmptyObject<T extends z.ZodRawShape>(schema: z.ZodObject<T>, message: string) {
  return schema.strict().refine((value) => Object.keys(value).length > 0, { message });
}

const localeEntrySchema = z
  .object({
    status: translationStatusEnum,
    messages: messageMapSchema,
  })
  .strict();

const localePatchSchema = z
  .object({
    status: translationStatusEnum.optional(),
    messages: messageMapSchema.optional(),
    remove: nonEmptyPathListSchema.optional(),
  })
  .strict()
  .refine((entry) => entry.status !== undefined || entry.messages !== undefined || entry.remove !== undefined, {
    message: "Locale patch must include at least one of status, messages, or remove.",
  });

function localeRecordSchema<T extends z.ZodTypeAny>(entrySchema: T) {
  return z
    .record(z.string(), entrySchema)
    .superRefine((record, ctx) => {
      const keys = Object.keys(record);
      if (keys.length === 0) {
        ctx.addIssue({ code: "custom", message: "At least one locale entry is required." });
        return;
      }
      for (const key of keys) {
        if (!locales.includes(key as Locale)) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: `Unsupported locale "${key}". Supported locales: ${locales.join(", ")}.`,
          });
        }
      }
    }) as z.ZodType<Partial<Record<Locale, z.infer<T>>>>;
}

const initialTranslationsSchema = localeRecordSchema(localeEntrySchema);

const managedToolsWhenSchema = nonEmptyObject(
  z.object({
    app: z.enum(TOOL_APPS).optional(),
    slug: slugSchema.nullable().optional(),
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    sort_order: z.number().int().min(0).optional(),
    enabled: z.boolean().optional(),
    archived: z.boolean().optional(),
  }),
  "when must specify at least one managed_tools column.",
);

const managedToolsSetSchema = nonEmptyObject(
  z.object({
    slug: slugSchema.nullable().optional(),
    icon: mediaRef.nullable().optional(),
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    sort_order: z.number().int().min(0).optional(),
    enabled: z.boolean().optional(),
    archived: z.boolean().optional(),
  }),
  "set must specify at least one managed_tools column.",
);

const createManagedToolOp = z
  .object({
    op: z.literal("create"),
    on: z.literal("managed_tools"),
    ifExists: z.enum(["skip", "error"]).default("error"),
    data: z
      .object({
        app: z.enum(TOOL_APPS),
        slug: slugSchema.nullable().optional(),
        icon: mediaRef.nullable().optional(),
        name: z.string().min(1),
        description: z.string(),
        sort_order: z.number().int().min(0).optional(),
        enabled: z.boolean().default(false),
        archived: z.boolean().default(false),
        spec: jsonObjectSchema.nullable().optional(),
        spec_draft: jsonObjectSchema.nullable().optional(),
        translations: initialTranslationsSchema.optional(),
      })
      .strict(),
  })
  .strict();

const updateManagedToolOp = z
  .object({
    op: z.literal("update"),
    on: z.literal("managed_tools"),
    set: managedToolsSetSchema,
    when: managedToolsWhenSchema.optional(),
  })
  .strict();

const deleteManagedToolOp = z
  .object({
    op: z.literal("delete"),
    on: z.literal("managed_tools"),
    ifMissing: z.enum(["skip", "error"]).default("skip"),
  })
  .strict();

const specPatchFields = {
  set: z
    .record(z.string().min(1), z.unknown())
    .refine((value) => Object.keys(value).length > 0, { message: "set must not be empty." })
    .optional(),
  remove: nonEmptyPathListSchema.optional(),
  insertFieldAfter: z
    .record(z.string().min(1), z.string().nullable())
    .refine((value) => Object.keys(value).length > 0, { message: "insertFieldAfter must not be empty." })
    .optional(),
};

const updateSpecOp = z
  .object({
    op: z.literal("update"),
    on: z.literal("spec"),
    ...specPatchFields,
  })
  .strict()
  .refine((op) => op.set !== undefined || op.remove !== undefined || op.insertFieldAfter !== undefined, {
    message: "spec update must include at least one of set, remove, or insertFieldAfter.",
  });

const replaceSpecOp = z
  .object({
    op: z.literal("replace"),
    on: z.literal("spec"),
    data: jsonObjectSchema,
  })
  .strict();

const updateSpecDraftOp = z
  .object({
    op: z.literal("update"),
    on: z.literal("spec_draft"),
    ...specPatchFields,
  })
  .strict()
  .refine((op) => op.set !== undefined || op.remove !== undefined || op.insertFieldAfter !== undefined, {
    message: "spec_draft update must include at least one of set, remove, or insertFieldAfter.",
  });

const replaceSpecDraftOp = z
  .object({
    op: z.literal("replace"),
    on: z.literal("spec_draft"),
    data: jsonObjectSchema,
  })
  .strict();

const deleteSpecDraftOp = z
  .object({
    op: z.literal("delete"),
    on: z.literal("spec_draft"),
  })
  .strict();

const updateTranslationsOp = z
  .object({
    op: z.literal("update"),
    on: z.literal("translations"),
    data: localeRecordSchema(localePatchSchema),
  })
  .strict();

const replaceTranslationsOp = z
  .object({
    op: z.literal("replace"),
    on: z.literal("translations"),
    data: localeRecordSchema(localeEntrySchema),
  })
  .strict();

const deleteTranslationsOp = z
  .object({
    op: z.literal("delete"),
    on: z.literal("translations"),
    locales: z.array(localeEnum).min(1),
  })
  .strict();

const toolContentColumnsSchema = z.object({
  category: z.string().min(1).nullable().optional(),
  published_at: z.iso.datetime().nullable().optional(),
});

const updateToolContentOp = z
  .object({
    op: z.literal("update"),
    on: z.literal("tool_content"),
    set: nonEmptyObject(toolContentColumnsSchema, "set must specify at least one tool_content column."),
    when: nonEmptyObject(toolContentColumnsSchema, "when must specify at least one tool_content column.").optional(),
  })
  .strict();

const deleteToolContentOp = z
  .object({
    op: z.literal("delete"),
    on: z.literal("tool_content"),
    ifMissing: z.enum(["skip", "error"]).default("skip"),
  })
  .strict();

export const OPERATION_SCHEMAS = {
  "create:managed_tools": createManagedToolOp,
  "update:managed_tools": updateManagedToolOp,
  "delete:managed_tools": deleteManagedToolOp,
  "update:spec": updateSpecOp,
  "replace:spec": replaceSpecOp,
  "update:spec_draft": updateSpecDraftOp,
  "replace:spec_draft": replaceSpecDraftOp,
  "delete:spec_draft": deleteSpecDraftOp,
  "update:translations": updateTranslationsOp,
  "replace:translations": replaceTranslationsOp,
  "delete:translations": deleteTranslationsOp,
  "update:tool_content": updateToolContentOp,
  "delete:tool_content": deleteToolContentOp,
} as const;

export type CreateManagedToolOp = z.infer<typeof createManagedToolOp>;
export type UpdateManagedToolOp = z.infer<typeof updateManagedToolOp>;
export type DeleteManagedToolOp = z.infer<typeof deleteManagedToolOp>;
export type UpdateSpecOp = z.infer<typeof updateSpecOp>;
export type ReplaceSpecOp = z.infer<typeof replaceSpecOp>;
export type UpdateSpecDraftOp = z.infer<typeof updateSpecDraftOp>;
export type ReplaceSpecDraftOp = z.infer<typeof replaceSpecDraftOp>;
export type DeleteSpecDraftOp = z.infer<typeof deleteSpecDraftOp>;
export type UpdateTranslationsOp = z.infer<typeof updateTranslationsOp>;
export type ReplaceTranslationsOp = z.infer<typeof replaceTranslationsOp>;
export type DeleteTranslationsOp = z.infer<typeof deleteTranslationsOp>;
export type UpdateToolContentOp = z.infer<typeof updateToolContentOp>;
export type DeleteToolContentOp = z.infer<typeof deleteToolContentOp>;

export type ToolMigrationOperation =
  | CreateManagedToolOp
  | UpdateManagedToolOp
  | DeleteManagedToolOp
  | UpdateSpecOp
  | ReplaceSpecOp
  | UpdateSpecDraftOp
  | ReplaceSpecDraftOp
  | DeleteSpecDraftOp
  | UpdateTranslationsOp
  | ReplaceTranslationsOp
  | DeleteTranslationsOp
  | UpdateToolContentOp
  | DeleteToolContentOp;

const rawMigrationEnvelopeSchema = z
  .object({
    version: z.literal(1),
    tool_id: z
      .string()
      .regex(TOOL_ID_PATTERN, "tool_id must follow '<app>.<kebab-case-key>' (paperwork, devtools, or media)."),
    summary: z.string().min(1).max(500).optional(),
    operations: z.array(z.unknown()).min(1, "operations must contain at least one operation."),
  })
  .strict();

export type ToolJsonMigration = {
  version: 1;
  tool_id: string;
  summary?: string;
  operations: ToolMigrationOperation[];
};

export type JsonMigrationParseResult =
  | { ok: true; migration: ToolJsonMigration }
  | { ok: false; issues: string[] };

function formatZodIssues(issues: readonly z.ZodIssue[], prefix = ""): string[] {
  return issues.map((issue) => {
    const path = [prefix, ...issue.path.map(String)].filter(Boolean).join(".");
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}

export function parseToolJsonMigration(raw: unknown): JsonMigrationParseResult {
  const envelope = rawMigrationEnvelopeSchema.safeParse(raw);
  if (!envelope.success) {
    return { ok: false, issues: formatZodIssues(envelope.error.issues) };
  }

  const issues: string[] = [];
  const operations: ToolMigrationOperation[] = [];
  const allowedPairs = Object.keys(OPERATION_SCHEMAS)
    .map((pair) => {
      const [op, on] = pair.split(":");
      return `{ op: "${op}", on: "${on}" }`;
    })
    .join(", ");

  envelope.data.operations.forEach((entry, index) => {
    const pathPrefix = `operations.${index}`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      issues.push(`${pathPrefix}: Operation must be an object.`);
      return;
    }
    const { op, on } = entry as Record<string, unknown>;
    if (typeof op !== "string" || typeof on !== "string") {
      issues.push(`${pathPrefix}: Operation must define string 'op' and 'on' keys.`);
      return;
    }
    const pairKey = `${op}:${on}` as keyof typeof OPERATION_SCHEMAS;
    const schema = OPERATION_SCHEMAS[pairKey];
    if (!schema) {
      issues.push(
        `${pathPrefix}: Unsupported operation { op: "${op}", on: "${on}" }. Allowed pairs: ${allowedPairs}.`,
      );
      return;
    }
    const parsed = schema.safeParse(entry);
    if (!parsed.success) {
      issues.push(...formatZodIssues(parsed.error.issues, pathPrefix));
      return;
    }
    operations.push(parsed.data as ToolMigrationOperation);
  });

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    migration: {
      version: envelope.data.version,
      tool_id: envelope.data.tool_id,
      ...(envelope.data.summary !== undefined ? { summary: envelope.data.summary } : {}),
      operations,
    },
  };
}

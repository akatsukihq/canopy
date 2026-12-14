import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import type { Locale } from "../i18n/config.ts";
import type { SystemLimits } from "../tool-framework/limits.ts";
import { validateToolTranslation, type ToolTranslations } from "../tool-framework/translations.ts";
import {
  discoverToolMigrations,
  matchesToolFilter,
  type DiscoveredMigration,
  type MigrationScope,
} from "./discovery.ts";
import {
  applySpecPatch,
  applyTranslationsDelete,
  applyTranslationsReplace,
  applyTranslationsUpdate,
  matchesWhen,
} from "./patch.ts";
import type {
  CreateManagedToolOp,
  DeleteManagedToolOp,
  DeleteToolContentOp,
  DeleteTranslationsOp,
  ReplaceSpecDraftOp,
  ReplaceSpecOp,
  ReplaceTranslationsOp,
  ToolJsonMigration,
  ToolMigrationOperation,
  UpdateManagedToolOp,
  UpdateSpecDraftOp,
  UpdateSpecOp,
  UpdateToolContentOp,
  UpdateTranslationsOp,
} from "./schema.ts";
import {
  deriveEnglishSource,
  parseStoredSpec,
  syncEnglishTranslations,
  validateSpecForTool,
  validateTranslationsForTool,
  type ManagedToolRecord,
} from "./validation.ts";

export type SqlQueryClient = {
  query: <T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: T[]; rowCount?: number | null }>;
};

export type MjsMigrationHelpers = {
  loadSystemLimits: () => Promise<SystemLimits>;
  getToolForUpdate: (toolId: string) => Promise<ManagedToolRecord>;
  saveValidatedSpec: (
    toolId: string,
    nextSpec: Record<string, unknown>,
    options?: { allowDirtyDraft?: boolean },
  ) => Promise<void>;
  saveValidatedSpecDraft: (toolId: string, nextDraft: Record<string, unknown> | null) => Promise<void>;
  saveValidatedTranslations: (
    toolId: string,
    nextTranslations: ToolTranslations,
    touchedLocales: readonly Locale[],
  ) => Promise<void>;
};

export type MjsMigrationContext = {
  tx: SqlQueryClient;
  toolId: string | null;
  tool: ManagedToolRecord | null;
  helpers: MjsMigrationHelpers;
};

type LoadedMjsModule = {
  scope: MigrationScope;
  toolId: string | null;
  summary: string | null;
  up: (context: MjsMigrationContext) => Promise<void> | void;
};

export type OperationReport = {
  op: ToolMigrationOperation["op"];
  on: ToolMigrationOperation["on"];
  status: "applied" | "skipped";
  detail: string;
};

export type MigrationRunEntry = {
  id: string;
  scope: MigrationScope;
  toolId: string | null;
  format: "json" | "mjs";
  status: "skipped_applied" | "applied" | "dry_run_ok" | "dry_run_pending_mjs";
  summary: string | null;
  operations: OperationReport[];
  durationMs: number;
};

export type RunToolMigrationsOptions = {
  rootDir: string;
  apply: boolean;
  toolFilter?: string;
  allowDirtyDraft?: boolean;
  appliedBy?: string;
};

export type RunToolMigrationsResult = {
  mode: "dry-run" | "apply";
  discovered: number;
  applied: MigrationRunEntry[];
  skipped: MigrationRunEntry[];
  entries: MigrationRunEntry[];
};

type AppliedMigrationRow = {
  id: string;
  checksum: string;
  scope: MigrationScope;
  tool_id: string | null;
};

type ToolContentDbRow = {
  tool_id: string;
  category: string | null;
  published_at: Date | string | null;
};

const TOOL_ID_PATTERN = /^(paperwork|devtools|media|pdf|design)\.[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function assertTrackingTableExists(client: SqlQueryClient): Promise<void> {
  const { rows } = await client.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_name = 'tool_data_migrations'
     ) AS exists`,
  );
  if (!rows[0]?.exists) {
    throw new Error(
      'Table "tool_data_migrations" does not exist. Run "pnpm db:migrate 0022-tool-data-migrations --env <env>" first.',
    );
  }
}

async function hasTable(client: SqlQueryClient, tableName: string): Promise<boolean> {
  const { rows } = await client.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_name = $1
     ) AS exists`,
    [tableName],
  );
  return Boolean(rows[0]?.exists);
}

async function loadSystemLimitsFromClient(client: SqlQueryClient): Promise<SystemLimits> {
  if (!(await hasTable(client, "system_limits"))) return {};
  const { rows } = await client.query<{ key: string; value: string | number }>("SELECT key, value FROM system_limits");
  return Object.fromEntries(rows.map((row) => [row.key, Number(row.value)]));
}

async function selectToolForUpdate(client: SqlQueryClient, toolId: string): Promise<ManagedToolRecord | null> {
  const { rows } = await client.query<ManagedToolRecord>(
    `SELECT tool_id, app, slug, icon, name, description, sort_order, translations, spec, spec_draft, enabled, archived
     FROM managed_tools
     WHERE tool_id = $1
     FOR UPDATE`,
    [toolId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    ...row,
    sort_order: Number(row.sort_order),
    translations: (row.translations ?? {}) as ToolTranslations,
    spec: (row.spec ?? null) as Record<string, unknown> | null,
    spec_draft: (row.spec_draft ?? null) as Record<string, unknown> | null,
  };
}

async function requireToolForUpdate(client: SqlQueryClient, toolId: string): Promise<ManagedToolRecord> {
  const row = await selectToolForUpdate(client, toolId);
  if (!row) throw new Error(`Unknown tool_id "${toolId}" in managed_tools.`);
  return row;
}

async function loadMjsModule(migration: DiscoveredMigration): Promise<LoadedMjsModule> {
  const url = `${pathToFileURL(migration.filePath).href}?checksum=${migration.checksum}`;
  const mod = (await import(url)) as Record<string, unknown>;
  if (typeof mod.up !== "function") {
    throw new Error(`Migration ${migration.id} must export an async function "up".`);
  }

  const summary = typeof mod.summary === "string" && mod.summary.trim() ? mod.summary.trim() : null;

  if (migration.scope === "global") {
    if (mod.scope !== "global") {
      throw new Error(`Cross-tool migration ${migration.id} in tools/_migrations/ must export scope = "global".`);
    }
    if (mod.tool_id !== undefined && mod.tool_id !== null) {
      throw new Error(`Cross-tool migration ${migration.id} must not export tool_id.`);
    }
    return {
      scope: "global",
      toolId: null,
      summary,
      up: mod.up as LoadedMjsModule["up"],
    };
  }

  if (typeof mod.tool_id !== "string" || !TOOL_ID_PATTERN.test(mod.tool_id)) {
    throw new Error(
      `Tool migration ${migration.id} must export a valid "tool_id" string (e.g. "devtools.json-viewer").`,
    );
  }
  if (migration.owner === "paperwork") {
    if (!mod.tool_id.startsWith("paperwork.")) {
      throw new Error(
        `Migration ${migration.id} lives in app/paperwork/migrations/ so tool_id must start with "paperwork.".`,
      );
    }
  } else if (mod.tool_id.split(".")[1] !== migration.owner) {
    throw new Error(
      `Migration ${migration.id} lives in tools/${migration.owner}/migrations/ so tool_id must target "${migration.owner}" (got "${mod.tool_id}").`,
    );
  }

  return {
    scope: "tool",
    toolId: mod.tool_id,
    summary,
    up: mod.up as LoadedMjsModule["up"],
  };
}

async function saveSpecWithSync(
  client: SqlQueryClient,
  tool: ManagedToolRecord,
  nextSpecObject: Record<string, unknown>,
  systemLimits: SystemLimits,
  options: { allowDirtyDraft: boolean },
): Promise<void> {
  if (tool.spec_draft !== null && !options.allowDirtyDraft) {
    throw new Error(
      `Cannot update spec for ${tool.tool_id}: an unpublished spec_draft exists. Publish or discard it first, delete spec_draft in an earlier operation, or pass --allow-dirty-draft.`,
    );
  }
  const parsedNext = validateSpecForTool(nextSpecObject, tool, systemLimits);
  const beforeSource = deriveEnglishSource(parseStoredSpec(tool.spec), tool);
  const afterSource = deriveEnglishSource(parsedNext, tool);
  const nextTranslations = tool.translations?.en
    ? syncEnglishTranslations(tool.translations, beforeSource, afterSource)
    : ({ ...tool.translations, en: { status: "published", messages: afterSource } } as ToolTranslations);

  await client.query(
    `UPDATE managed_tools
     SET spec = $1::json, translations = $2::jsonb, updated_at = now()
     WHERE tool_id = $3`,
    [JSON.stringify(nextSpecObject), JSON.stringify(nextTranslations), tool.tool_id],
  );
}

async function executeCreateManagedTool(
  client: SqlQueryClient,
  toolId: string,
  op: CreateManagedToolOp,
  systemLimits: SystemLimits,
): Promise<OperationReport> {
  const existing = await selectToolForUpdate(client, toolId);
  if (existing) {
    if (op.ifExists === "skip") {
      return { op: op.op, on: op.on, status: "skipped", detail: `${toolId} already exists` };
    }
    throw new Error(`Cannot create managed_tools row "${toolId}": row already exists.`);
  }

  const data = op.data;
  const appPrefix = toolId.split(".")[0];
  if (appPrefix !== data.app) {
    throw new Error(`tool_id "${toolId}" does not match data.app "${data.app}".`);
  }

  const targetIdentity = { tool_id: toolId, app: data.app };
  const parsedSpec = data.spec ? validateSpecForTool(data.spec, targetIdentity, systemLimits) : null;
  if (data.spec_draft) {
    validateSpecForTool(data.spec_draft, targetIdentity, systemLimits);
  }

  let sortOrder = data.sort_order;
  if (sortOrder === undefined) {
    const { rows } = await client.query<{ next_order: number }>(
      "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM managed_tools WHERE app = $1",
      [data.app],
    );
    sortOrder = Number(rows[0]?.next_order ?? 0);
  }

  let translations: ToolTranslations = data.translations ? structuredClone(data.translations) : {};
  const draftRecord = {
    tool_id: toolId,
    app: data.app,
    name: data.name,
    description: data.description,
    translations,
  };
  const requiredEnglish = deriveEnglishSource(parsedSpec, draftRecord);

  if (!translations.en) {
    translations = {
      ...translations,
      en: { status: "published", messages: requiredEnglish },
    };
  }

  const touchedLocales = Object.keys(translations) as Locale[];
  validateTranslationsForTool(toolId, translations, requiredEnglish, touchedLocales, {
    enabled: data.enabled,
  });

  await client.query(
    `INSERT INTO managed_tools (
       tool_id, app, slug, icon, name, description, sort_order,
       translations, spec, spec_draft, enabled, archived, updated_at
     ) VALUES (
       $1, $2, $3, $4::jsonb, $5, $6, $7,
       $8::jsonb, $9::json, $10::json, $11, $12, now()
     )`,
    [
      toolId,
      data.app,
      data.slug ?? null,
      data.icon === undefined || data.icon === null ? null : JSON.stringify(data.icon),
      data.name,
      data.description,
      sortOrder,
      JSON.stringify(translations),
      data.spec ? JSON.stringify(data.spec) : null,
      data.spec_draft ? JSON.stringify(data.spec_draft) : null,
      data.enabled,
      data.archived,
    ],
  );

  return {
    op: op.op,
    on: op.on,
    status: "applied",
    detail: `created ${toolId} (app=${data.app}, sort_order=${sortOrder}, enabled=${data.enabled})`,
  };
}

async function executeUpdateManagedTool(
  client: SqlQueryClient,
  toolId: string,
  op: UpdateManagedToolOp,
): Promise<OperationReport> {
  const row = await requireToolForUpdate(client, toolId);
  if (!matchesWhen(row as unknown as Record<string, unknown>, op.when)) {
    return { op: op.op, on: op.on, status: "skipped", detail: `when guard did not match for ${toolId}` };
  }

  const nextName = op.set.name ?? row.name;
  const nextDescription = op.set.description ?? row.description;
  const nextEnabled = op.set.enabled ?? row.enabled;
  const parsedSpec = parseStoredSpec(row.spec);

  let nextTranslations = row.translations;
  let translationsUpdated = false;
  if ((op.set.name !== undefined || op.set.description !== undefined) && row.translations?.en) {
    const beforeSource = deriveEnglishSource(parsedSpec, row);
    const afterSource = deriveEnglishSource(parsedSpec, {
      ...row,
      name: nextName,
      description: nextDescription,
    });
    nextTranslations = syncEnglishTranslations(row.translations, beforeSource, afterSource);
    translationsUpdated = true;
  }

  if (nextEnabled) {
    const requiredEnglish = deriveEnglishSource(parsedSpec, {
      ...row,
      name: nextName,
      description: nextDescription,
      translations: nextTranslations,
    });
    const english = nextTranslations?.en;
    if (english?.status !== "published") {
      throw new Error(`Cannot enable ${toolId}: English ("en") translations must be published.`);
    }
    const issues = validateToolTranslation("en", english.messages, requiredEnglish, { publish: true });
    if (issues.length > 0) {
      throw new Error(
        `Cannot enable ${toolId}: English translations are incomplete (${issues[0]!.key}: ${issues[0]!.message}).`,
      );
    }
  }

  const assignments: string[] = [];
  const values: unknown[] = [];
  const push = (column: string, value: unknown, cast = "") => {
    values.push(value);
    assignments.push(`${column} = $${values.length}${cast}`);
  };

  if (op.set.slug !== undefined) push("slug", op.set.slug);
  if (op.set.icon !== undefined) push("icon", op.set.icon === null ? null : JSON.stringify(op.set.icon), "::jsonb");
  if (op.set.name !== undefined) push("name", op.set.name);
  if (op.set.description !== undefined) push("description", op.set.description);
  if (op.set.sort_order !== undefined) push("sort_order", op.set.sort_order);
  if (op.set.enabled !== undefined) push("enabled", op.set.enabled);
  if (op.set.archived !== undefined) push("archived", op.set.archived);
  if (translationsUpdated) push("translations", JSON.stringify(nextTranslations), "::jsonb");

  assignments.push("updated_at = now()");
  values.push(toolId);

  await client.query(`UPDATE managed_tools SET ${assignments.join(", ")} WHERE tool_id = $${values.length}`, values);

  return {
    op: op.op,
    on: op.on,
    status: "applied",
    detail: `updated ${Object.keys(op.set).join(", ")} on ${toolId}`,
  };
}

async function executeDeleteManagedTool(
  client: SqlQueryClient,
  toolId: string,
  op: DeleteManagedToolOp,
): Promise<OperationReport> {
  const existing = await selectToolForUpdate(client, toolId);
  if (!existing) {
    if (op.ifMissing === "skip") {
      return { op: op.op, on: op.on, status: "skipped", detail: `${toolId} not found` };
    }
    throw new Error(`Cannot delete managed_tools row "${toolId}": row does not exist.`);
  }
  await client.query("DELETE FROM managed_tools WHERE tool_id = $1", [toolId]);
  return { op: op.op, on: op.on, status: "applied", detail: `deleted ${toolId}` };
}

async function executeUpdateSpec(
  client: SqlQueryClient,
  toolId: string,
  op: UpdateSpecOp,
  systemLimits: SystemLimits,
  options: { allowDirtyDraft: boolean },
): Promise<OperationReport> {
  const row = await requireToolForUpdate(client, toolId);
  if (!row.spec) {
    throw new Error(`Cannot patch null spec for ${toolId}; use { op: "replace", on: "spec" } instead.`);
  }
  const nextSpec = applySpecPatch(row.spec, op);
  await saveSpecWithSync(client, row, nextSpec, systemLimits, options);
  const parts = [
    op.set ? `set ${Object.keys(op.set).length}` : null,
    op.remove ? `remove ${op.remove.length}` : null,
    op.insertFieldAfter ? `reorder ${Object.keys(op.insertFieldAfter).length}` : null,
  ].filter(Boolean);
  return { op: op.op, on: op.on, status: "applied", detail: `patched spec (${parts.join(", ")})` };
}

async function executeReplaceSpec(
  client: SqlQueryClient,
  toolId: string,
  op: ReplaceSpecOp,
  systemLimits: SystemLimits,
  options: { allowDirtyDraft: boolean },
): Promise<OperationReport> {
  const row = await requireToolForUpdate(client, toolId);
  await saveSpecWithSync(client, row, op.data, systemLimits, options);
  return { op: op.op, on: op.on, status: "applied", detail: `replaced spec on ${toolId}` };
}

async function executeUpdateSpecDraft(
  client: SqlQueryClient,
  toolId: string,
  op: UpdateSpecDraftOp,
  systemLimits: SystemLimits,
): Promise<OperationReport> {
  const row = await requireToolForUpdate(client, toolId);
  const base = row.spec_draft ?? row.spec;
  if (!base) {
    throw new Error(
      `Cannot patch null spec_draft when spec is also null for ${toolId}; use { op: "replace", on: "spec_draft" } instead.`,
    );
  }
  const nextDraft = applySpecPatch(base, op);
  validateSpecForTool(nextDraft, row, systemLimits);
  await client.query("UPDATE managed_tools SET spec_draft = $1::json, updated_at = now() WHERE tool_id = $2", [
    JSON.stringify(nextDraft),
    toolId,
  ]);
  return { op: op.op, on: op.on, status: "applied", detail: `patched spec_draft on ${toolId}` };
}

async function executeReplaceSpecDraft(
  client: SqlQueryClient,
  toolId: string,
  op: ReplaceSpecDraftOp,
  systemLimits: SystemLimits,
): Promise<OperationReport> {
  const row = await requireToolForUpdate(client, toolId);
  validateSpecForTool(op.data, row, systemLimits);
  await client.query("UPDATE managed_tools SET spec_draft = $1::json, updated_at = now() WHERE tool_id = $2", [
    JSON.stringify(op.data),
    toolId,
  ]);
  return { op: op.op, on: op.on, status: "applied", detail: `replaced spec_draft on ${toolId}` };
}

async function executeDeleteSpecDraft(client: SqlQueryClient, toolId: string): Promise<OperationReport> {
  await requireToolForUpdate(client, toolId);
  await client.query("UPDATE managed_tools SET spec_draft = NULL, updated_at = now() WHERE tool_id = $1", [toolId]);
  return { op: "delete", on: "spec_draft", status: "applied", detail: `cleared spec_draft on ${toolId}` };
}

async function executeUpdateTranslations(
  client: SqlQueryClient,
  toolId: string,
  op: UpdateTranslationsOp,
): Promise<OperationReport> {
  const row = await requireToolForUpdate(client, toolId);
  const { next, touchedLocales } = applyTranslationsUpdate(row.translations, op.data);
  const requiredEnglish = deriveEnglishSource(parseStoredSpec(row.spec), { ...row, translations: next });
  validateTranslationsForTool(toolId, next, requiredEnglish, touchedLocales, { enabled: row.enabled });
  await client.query("UPDATE managed_tools SET translations = $1::jsonb, updated_at = now() WHERE tool_id = $2", [
    JSON.stringify(next),
    toolId,
  ]);
  return {
    op: op.op,
    on: op.on,
    status: "applied",
    detail: `updated locales [${touchedLocales.join(", ")}]`,
  };
}

async function executeReplaceTranslations(
  client: SqlQueryClient,
  toolId: string,
  op: ReplaceTranslationsOp,
): Promise<OperationReport> {
  const row = await requireToolForUpdate(client, toolId);
  const { next, touchedLocales } = applyTranslationsReplace(row.translations, op.data);
  const requiredEnglish = deriveEnglishSource(parseStoredSpec(row.spec), { ...row, translations: next });
  validateTranslationsForTool(toolId, next, requiredEnglish, touchedLocales, { enabled: row.enabled });
  await client.query("UPDATE managed_tools SET translations = $1::jsonb, updated_at = now() WHERE tool_id = $2", [
    JSON.stringify(next),
    toolId,
  ]);
  return {
    op: op.op,
    on: op.on,
    status: "applied",
    detail: `replaced locales [${touchedLocales.join(", ")}]`,
  };
}

async function executeDeleteTranslations(
  client: SqlQueryClient,
  toolId: string,
  op: DeleteTranslationsOp,
): Promise<OperationReport> {
  const row = await requireToolForUpdate(client, toolId);
  const { next, deletedLocales } = applyTranslationsDelete(row.translations, op.locales, { enabled: row.enabled });
  await client.query("UPDATE managed_tools SET translations = $1::jsonb, updated_at = now() WHERE tool_id = $2", [
    JSON.stringify(next),
    toolId,
  ]);
  return {
    op: op.op,
    on: op.on,
    status: "applied",
    detail: deletedLocales.length ? `deleted locales [${deletedLocales.join(", ")}]` : "no matching locales to delete",
  };
}

async function executeUpdateToolContent(
  client: SqlQueryClient,
  toolId: string,
  op: UpdateToolContentOp,
): Promise<OperationReport> {
  await requireToolForUpdate(client, toolId);
  const { rows } = await client.query<ToolContentDbRow>(
    "SELECT tool_id, category, published_at FROM tool_content WHERE tool_id = $1 FOR UPDATE",
    [toolId],
  );
  const existing = rows[0] ?? null;
  const currentForGuard: Record<string, unknown> = existing
    ? { category: existing.category, published_at: existing.published_at }
    : { category: null, published_at: null };

  if (!matchesWhen(currentForGuard, op.when)) {
    return { op: op.op, on: op.on, status: "skipped", detail: `when guard did not match tool_content for ${toolId}` };
  }

  if (!existing) {
    await client.query(
      `INSERT INTO tool_content (tool_id, category, published_at, updated_at)
       VALUES ($1, $2, $3::timestamptz, now())`,
      [toolId, op.set.category ?? null, op.set.published_at ?? null],
    );
  } else {
    const assignments: string[] = [];
    const values: unknown[] = [];
    if (op.set.category !== undefined) {
      values.push(op.set.category);
      assignments.push(`category = $${values.length}`);
    }
    if (op.set.published_at !== undefined) {
      values.push(op.set.published_at);
      assignments.push(`published_at = $${values.length}::timestamptz`);
    }
    assignments.push("updated_at = now()");
    values.push(toolId);
    await client.query(`UPDATE tool_content SET ${assignments.join(", ")} WHERE tool_id = $${values.length}`, values);
  }

  return {
    op: op.op,
    on: op.on,
    status: "applied",
    detail: `updated tool_content (${Object.keys(op.set).join(", ")})`,
  };
}

async function executeDeleteToolContent(
  client: SqlQueryClient,
  toolId: string,
  op: DeleteToolContentOp,
): Promise<OperationReport> {
  const { rows } = await client.query<{ tool_id: string }>(
    "SELECT tool_id FROM tool_content WHERE tool_id = $1 FOR UPDATE",
    [toolId],
  );
  if (!rows[0]) {
    if (op.ifMissing === "skip") {
      return { op: op.op, on: op.on, status: "skipped", detail: `tool_content row for ${toolId} not found` };
    }
    throw new Error(`Cannot delete tool_content row for "${toolId}": row does not exist.`);
  }
  await client.query("DELETE FROM tool_content WHERE tool_id = $1", [toolId]);
  return { op: op.op, on: op.on, status: "applied", detail: `deleted tool_content for ${toolId}` };
}

async function executeJsonOperations(
  client: SqlQueryClient,
  migration: ToolJsonMigration,
  systemLimits: SystemLimits,
  options: { allowDirtyDraft: boolean },
): Promise<OperationReport[]> {
  const reports: OperationReport[] = [];
  for (const op of migration.operations) {
    if (op.on === "managed_tools" && op.op === "create") {
      reports.push(await executeCreateManagedTool(client, migration.tool_id, op, systemLimits));
    } else if (op.on === "managed_tools" && op.op === "update") {
      reports.push(await executeUpdateManagedTool(client, migration.tool_id, op));
    } else if (op.on === "managed_tools" && op.op === "delete") {
      reports.push(await executeDeleteManagedTool(client, migration.tool_id, op));
    } else if (op.on === "spec" && op.op === "update") {
      reports.push(await executeUpdateSpec(client, migration.tool_id, op, systemLimits, options));
    } else if (op.on === "spec" && op.op === "replace") {
      reports.push(await executeReplaceSpec(client, migration.tool_id, op, systemLimits, options));
    } else if (op.on === "spec_draft" && op.op === "update") {
      reports.push(await executeUpdateSpecDraft(client, migration.tool_id, op, systemLimits));
    } else if (op.on === "spec_draft" && op.op === "replace") {
      reports.push(await executeReplaceSpecDraft(client, migration.tool_id, op, systemLimits));
    } else if (op.on === "spec_draft" && op.op === "delete") {
      reports.push(await executeDeleteSpecDraft(client, migration.tool_id));
    } else if (op.on === "translations" && op.op === "update") {
      reports.push(await executeUpdateTranslations(client, migration.tool_id, op));
    } else if (op.on === "translations" && op.op === "replace") {
      reports.push(await executeReplaceTranslations(client, migration.tool_id, op));
    } else if (op.on === "translations" && op.op === "delete") {
      reports.push(await executeDeleteTranslations(client, migration.tool_id, op));
    } else if (op.on === "tool_content" && op.op === "update") {
      reports.push(await executeUpdateToolContent(client, migration.tool_id, op));
    } else if (op.on === "tool_content" && op.op === "delete") {
      reports.push(await executeDeleteToolContent(client, migration.tool_id, op));
    } else {
      const exhaustive: never = op;
      throw new Error(`Unhandled operation: ${JSON.stringify(exhaustive)}`);
    }
  }
  return reports;
}

function buildMjsHelpers(
  client: SqlQueryClient,
  systemLimits: SystemLimits,
  defaultAllowDirtyDraft: boolean,
): MjsMigrationHelpers {
  return {
    loadSystemLimits: async () => ({ ...systemLimits }),
    getToolForUpdate: (toolId) => requireToolForUpdate(client, toolId),
    saveValidatedSpec: async (toolId, nextSpec, opts) => {
      const tool = await requireToolForUpdate(client, toolId);
      await saveSpecWithSync(client, tool, nextSpec, systemLimits, {
        allowDirtyDraft: opts?.allowDirtyDraft ?? defaultAllowDirtyDraft,
      });
    },
    saveValidatedSpecDraft: async (toolId, nextDraft) => {
      const tool = await requireToolForUpdate(client, toolId);
      if (nextDraft !== null) {
        validateSpecForTool(nextDraft, tool, systemLimits);
      }
      await client.query("UPDATE managed_tools SET spec_draft = $1::json, updated_at = now() WHERE tool_id = $2", [
        nextDraft === null ? null : JSON.stringify(nextDraft),
        toolId,
      ]);
    },
    saveValidatedTranslations: async (toolId, nextTranslations, touchedLocales) => {
      const tool = await requireToolForUpdate(client, toolId);
      const requiredEnglish = deriveEnglishSource(parseStoredSpec(tool.spec), {
        ...tool,
        translations: nextTranslations,
      });
      validateTranslationsForTool(toolId, nextTranslations, requiredEnglish, touchedLocales, {
        enabled: tool.enabled,
      });
      await client.query("UPDATE managed_tools SET translations = $1::jsonb, updated_at = now() WHERE tool_id = $2", [
        JSON.stringify(nextTranslations),
        toolId,
      ]);
    },
  };
}

async function recordAppliedMigration(
  client: SqlQueryClient,
  params: {
    id: string;
    scope: MigrationScope;
    toolId: string | null;
    format: "json" | "mjs";
    checksum: string;
    summary: string | null;
    appliedBy: string | null;
    durationMs: number;
    operations: OperationReport[];
    writeAudit: boolean;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO tool_data_migrations (id, scope, tool_id, format, checksum, summary, applied_by, duration_ms, applied_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
    [
      params.id,
      params.scope,
      params.toolId,
      params.format,
      params.checksum,
      params.summary,
      params.appliedBy,
      params.durationMs,
    ],
  );

  if (params.writeAudit) {
    await client.query(
      `INSERT INTO audit_events (id, actor_user_id, action, target_type, target_id, metadata, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, now())`,
      [
        randomUUID(),
        params.appliedBy ?? "system:tool-migrations",
        "tool.data-migration-apply",
        params.scope === "tool" ? "tool" : "system",
        params.toolId ?? params.id,
        JSON.stringify({
          migrationId: params.id,
          format: params.format,
          summary: params.summary,
          operations: params.operations,
        }),
      ],
    );
  }
}

export async function runToolMigrations(
  client: SqlQueryClient,
  options: RunToolMigrationsOptions,
): Promise<RunToolMigrationsResult> {
  await assertTrackingTableExists(client);
  const discovered = await discoverToolMigrations(options.rootDir);

  const { rows: appliedRows } = await client.query<AppliedMigrationRow>(
    "SELECT id, checksum, scope, tool_id FROM tool_data_migrations",
  );
  const appliedMap = new Map(appliedRows.map((row) => [row.id, row]));

  // Verify immutable checksums across all discovered migrations before writing anything.
  for (const migration of discovered) {
    const existing = appliedMap.get(migration.id);
    if (existing && existing.checksum !== migration.checksum) {
      throw new Error(
        `Checksum mismatch for already-applied migration "${migration.id}". Expected ${existing.checksum}, got ${migration.checksum}. Never edit applied migrations; add a new timestamped file instead.`,
      );
    }
  }

  // Preload `.mjs` metadata so tool filtering and dry-run export validation work consistently.
  const mjsModules = new Map<string, LoadedMjsModule>();
  for (const migration of discovered) {
    if (migration.format !== "mjs" || appliedMap.has(migration.id)) continue;
    const loaded = await loadMjsModule(migration);
    mjsModules.set(migration.id, loaded);
    migration.toolId = loaded.toolId;
    migration.summary = loaded.summary;
  }

  const filtered = options.toolFilter
    ? discovered.filter((migration) => matchesToolFilter(migration, options.toolFilter!))
    : discovered;

  const systemLimits = await loadSystemLimitsFromClient(client);
  const auditAvailable = await hasTable(client, "audit_events");
  const allowDirtyDraft = Boolean(options.allowDirtyDraft);
  const appliedBy = options.appliedBy ?? null;

  const applied: MigrationRunEntry[] = [];
  const skipped: MigrationRunEntry[] = [];
  const entries: MigrationRunEntry[] = [];

  if (!options.apply) {
    // Run all pending JSON migrations inside one rolled-back transaction so chained
    // migrations (e.g. create tool -> update translations/content) validate together.
    await client.query("BEGIN");
    try {
      for (const migration of filtered) {
        if (appliedMap.has(migration.id)) {
          const entry: MigrationRunEntry = {
            id: migration.id,
            scope: migration.scope,
            toolId: migration.toolId ?? appliedMap.get(migration.id)?.tool_id ?? null,
            format: migration.format,
            status: "skipped_applied",
            summary: migration.summary,
            operations: [],
            durationMs: 0,
          };
          skipped.push(entry);
          entries.push(entry);
          continue;
        }

        const startedAt = Date.now();
        if (migration.format === "json") {
          try {
            const operations = await executeJsonOperations(client, migration.parsed!, systemLimits, {
              allowDirtyDraft,
            });
            const entry: MigrationRunEntry = {
              id: migration.id,
              scope: migration.scope,
              toolId: migration.toolId,
              format: "json",
              status: "dry_run_ok",
              summary: migration.summary,
              operations,
              durationMs: Date.now() - startedAt,
            };
            applied.push(entry);
            entries.push(entry);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            throw new Error(`Migration "${migration.id}" failed: ${message}`, { cause: error });
          }
        } else {
          const loaded = mjsModules.get(migration.id)!;
          const entry: MigrationRunEntry = {
            id: migration.id,
            scope: loaded.scope,
            toolId: loaded.toolId,
            format: "mjs",
            status: "dry_run_pending_mjs",
            summary: loaded.summary,
            operations: [],
            durationMs: Date.now() - startedAt,
          };
          applied.push(entry);
          entries.push(entry);
        }
      }
    } finally {
      await client.query("ROLLBACK");
    }

    return {
      mode: "dry-run",
      discovered: filtered.length,
      applied,
      skipped,
      entries,
    };
  }

  for (const migration of filtered) {
    if (appliedMap.has(migration.id)) {
      const entry: MigrationRunEntry = {
        id: migration.id,
        scope: migration.scope,
        toolId: migration.toolId ?? appliedMap.get(migration.id)?.tool_id ?? null,
        format: migration.format,
        status: "skipped_applied",
        summary: migration.summary,
        operations: [],
        durationMs: 0,
      };
      skipped.push(entry);
      entries.push(entry);
      continue;
    }

    const startedAt = Date.now();

    if (migration.format === "json") {
      const parsed = migration.parsed!;
      await client.query("BEGIN");
      try {
        const operations = await executeJsonOperations(client, parsed, systemLimits, { allowDirtyDraft });
        const durationMs = Date.now() - startedAt;

        await recordAppliedMigration(client, {
          id: migration.id,
          scope: migration.scope,
          toolId: migration.toolId,
          format: "json",
          checksum: migration.checksum,
          summary: migration.summary,
          appliedBy,
          durationMs,
          operations,
          writeAudit: auditAvailable,
        });
        await client.query("COMMIT");

        const entry: MigrationRunEntry = {
          id: migration.id,
          scope: migration.scope,
          toolId: migration.toolId,
          format: "json",
          status: "applied",
          summary: migration.summary,
          operations,
          durationMs,
        };
        applied.push(entry);
        entries.push(entry);
      } catch (error) {
        await client.query("ROLLBACK");
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Migration "${migration.id}" failed: ${message}`, { cause: error });
      }
    } else {
      const loaded = mjsModules.get(migration.id)!;
      await client.query("BEGIN");
      try {
        const tool = loaded.toolId ? await selectToolForUpdate(client, loaded.toolId) : null;
        const helpers = buildMjsHelpers(client, systemLimits, allowDirtyDraft);
        await loaded.up({ tx: client, toolId: loaded.toolId, tool, helpers });
        const durationMs = Date.now() - startedAt;

        await recordAppliedMigration(client, {
          id: migration.id,
          scope: loaded.scope,
          toolId: loaded.toolId,
          format: "mjs",
          checksum: migration.checksum,
          summary: loaded.summary,
          appliedBy,
          durationMs,
          operations: [],
          writeAudit: auditAvailable,
        });
        await client.query("COMMIT");

        const entry: MigrationRunEntry = {
          id: migration.id,
          scope: loaded.scope,
          toolId: loaded.toolId,
          format: "mjs",
          status: "applied",
          summary: loaded.summary,
          operations: [],
          durationMs,
        };
        applied.push(entry);
        entries.push(entry);
      } catch (error) {
        await client.query("ROLLBACK");
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Migration "${migration.id}" failed: ${message}`, { cause: error });
      }
    }
  }

  return {
    mode: "apply",
    discovered: filtered.length,
    applied,
    skipped,
    entries,
  };
}

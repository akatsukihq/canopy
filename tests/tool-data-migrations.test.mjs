import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, test } from "vitest";

import { discoverToolMigrations } from "../lib/tool-migrations/discovery.ts";
import { applySpecPatch } from "../lib/tool-migrations/patch.ts";
import { runToolMigrations } from "../lib/tool-migrations/runner.ts";
import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import { parseToolJsonMigration } from "../lib/tool-migrations/schema.ts";

const trackingSqlUrl = new URL(
  "../db/migration/0022-tool-data-migrations/0001_tool_data_migrations.sql",
  import.meta.url,
);

const tempDirs = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    await rm(dir, { recursive: true, force: true });
  }
});

async function createTempRepo() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "canopy-tool-migrations-"));
  tempDirs.push(dir);
  return dir;
}

async function writeMigrationFile(rootDir, relPath, content) {
  const fullPath = path.join(rootDir, relPath);
  await mkdir(path.dirname(fullPath), { recursive: true });
  const body = typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`;
  await writeFile(fullPath, body, "utf8");
  return fullPath;
}

function makeSampleSpec(toolId = "devtools.sample-tool", overrides = {}) {
  const app = toolId.startsWith("media.") ? "media" : "devtools";
  return {
    toolId,
    app,
    category: "json-tools",
    keywords: ["sample", "json"],
    name: "Sample Tool",
    description: "Run sample checks.",
    input: {
      kind: "text",
      label: "Sample input",
      placeholder: "Paste text",
      maxLength: 50_000,
    },
    settings: {
      fields: {
        indent: {
          kind: "number",
          label: "Indent",
          default: 2,
          min: 0,
          max: 8,
        },
        minify: {
          kind: "toggle",
          label: "Minify",
          default: false,
        },
      },
    },
    trigger: {
      mode: "manual",
      actionLabel: "Run sample",
    },
    capabilities: { copy: true },
    labels: {
      empty: "Enter input to run.",
      ready: "Result is ready.",
      running: "Running…",
    },
    messages: {
      runtimeHint: "Found {count, plural, one {# item} other {# items}}.",
    },
    content: {
      howToUse: ["Paste text and run."],
    },
    ...overrides,
  };
}

async function createTestDatabase() {
  const db = new PGlite();
  const trackingSql = await readFile(trackingSqlUrl, "utf8");

  await db.exec(`
    CREATE TABLE managed_tools (
      tool_id text PRIMARY KEY,
      app text NOT NULL,
      slug text,
      icon jsonb,
      name text NOT NULL,
      description text NOT NULL,
      sort_order integer NOT NULL DEFAULT 0,
      translations jsonb NOT NULL DEFAULT '{}'::jsonb,
      spec json,
      spec_draft json,
      enabled boolean NOT NULL DEFAULT false,
      archived boolean NOT NULL DEFAULT false,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now(),
      UNIQUE (app, slug),
      UNIQUE (app, sort_order),
      CHECK (jsonb_typeof(translations) = 'object'),
      CHECK (spec IS NULL OR json_typeof(spec) = 'object'),
      CHECK (spec_draft IS NULL OR json_typeof(spec_draft) = 'object')
    );

    CREATE OR REPLACE FUNCTION prevent_saved_tool_slug_change()
    RETURNS TRIGGER AS $$
    BEGIN
      IF OLD.slug IS NOT NULL AND NEW.slug IS DISTINCT FROM OLD.slug THEN
        RAISE EXCEPTION 'Tool slug is immutable after setup';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER managed_tools_immutable_slug
    BEFORE UPDATE ON managed_tools
    FOR EACH ROW
    EXECUTE FUNCTION prevent_saved_tool_slug_change();

    CREATE TABLE tool_content (
      tool_id text PRIMARY KEY REFERENCES managed_tools(tool_id) ON DELETE CASCADE,
      category text,
      keywords text[],
      seo_title text,
      seo_description text,
      content_doc jsonb,
      doc_version integer NOT NULL DEFAULT 1,
      published_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE system_limits (
      key text PRIMARY KEY,
      value bigint NOT NULL,
      unit text NOT NULL,
      description text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE audit_events (
      id text PRIMARY KEY,
      actor_user_id text NOT NULL,
      action text NOT NULL,
      target_type text NOT NULL,
      target_id text NOT NULL,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamp NOT NULL DEFAULT now()
    );

    INSERT INTO system_limits (key, value, unit, description)
    VALUES ('max_editable_text_chars', 100000, 'chars', 'Max editable text chars');
  `);

  // Apply the tracking table SQL twice to prove idempotency.
  await db.exec(trackingSql);
  await db.exec(trackingSql);

  return db;
}

describe("tool data migration schema validation", () => {
  test("accepts valid multi-operation direct-schema JSON migrations", () => {
    const parsed = parseToolJsonMigration({
      version: 1,
      tool_id: "devtools.sample-tool",
      summary: "Update spec, translations, and metadata",
      operations: [
        {
          op: "update",
          on: "spec",
          set: { "settings.fields.sortKeys": { kind: "toggle", label: "Sort keys", default: false } },
          insertFieldAfter: { sortKeys: "indent" },
        },
        {
          op: "update",
          on: "translations",
          data: {
            hi: {
              status: "draft",
              messages: { "settings.sortKeys.label": "कुंजियाँ क्रमबद्ध करें" },
            },
          },
        },
        {
          op: "update",
          on: "managed_tools",
          set: { description: "Updated description" },
          when: { description: "Old description" },
        },
      ],
    });
    expect(parsed.ok).toBe(true);
  });

  test("rejects unsupported op/on combinations, unknown columns, and invalid locales", () => {
    const invalidPair = parseToolJsonMigration({
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [{ op: "create", on: "spec", data: {} }],
    });
    expect(invalidPair.ok).toBe(false);
    expect(invalidPair.issues[0]).toMatch(/Unsupported operation \{ op: "create", on: "spec" \}/);

    const wrongColumn = parseToolJsonMigration({
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [{ op: "update", on: "managed_tools", set: { order: 5 } }],
    });
    expect(wrongColumn.ok).toBe(false);

    const badLocale = parseToolJsonMigration({
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [{ op: "update", on: "translations", data: { xx: { messages: { name: "X" } } } }],
    });
    expect(badLocale.ok).toBe(false);
    expect(badLocale.issues[0]).toMatch(/Unsupported locale "xx"/);
  });
});

describe("discovery and chronological ordering", () => {
  test("sorts migrations across tool, paperwork, and global folders by filename prefix", async () => {
    const rootDir = await createTempRepo();
    await writeMigrationFile(rootDir, "tools/b-tool/migrations/20261204_01_first.json", {
      version: 1,
      tool_id: "devtools.b-tool",
      operations: [{ op: "delete", on: "spec_draft" }],
    });
    await writeMigrationFile(rootDir, "tools/a-tool/migrations/20261204_02_second.json", {
      version: 1,
      tool_id: "devtools.a-tool",
      operations: [{ op: "delete", on: "spec_draft" }],
    });
    await writeMigrationFile(rootDir, "app/paperwork/migrations/20261204_03_paperwork.json", {
      version: 1,
      tool_id: "paperwork.invoice-generator",
      operations: [{ op: "update", on: "managed_tools", set: { description: "Invoice builder" } }],
    });
    await writeMigrationFile(
      rootDir,
      "tools/_migrations/20261204_04_global.mjs",
      'export const scope = "global"; export async function up() {}\n',
    );

    const found = await discoverToolMigrations(rootDir);
    expect(found.map((m) => m.id)).toEqual([
      "b-tool/20261204_01_first.json",
      "a-tool/20261204_02_second.json",
      "paperwork/20261204_03_paperwork.json",
      "_migrations/20261204_04_global.mjs",
    ]);
  });

  test("rejects invalid filenames and tool_id mismatches before any write", async () => {
    const badNameRoot = await createTempRepo();
    await writeMigrationFile(badNameRoot, "tools/sample-tool/migrations/fix_copy.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [{ op: "delete", on: "spec_draft" }],
    });
    await expect(discoverToolMigrations(badNameRoot)).rejects.toThrow(/Invalid migration filename/);

    const mismatchRoot = await createTempRepo();
    await writeMigrationFile(mismatchRoot, "tools/sample-tool/migrations/20261204_01_wrong_tool.json", {
      version: 1,
      tool_id: "devtools.other-tool",
      operations: [{ op: "delete", on: "spec_draft" }],
    });
    await expect(discoverToolMigrations(mismatchRoot)).rejects.toThrow(/must target "sample-tool"/);
  });
});

describe("tool data migration runner against Postgres (PGlite)", () => {
  test("dry-run validates chained migrations without persisting, and apply is idempotent", async () => {
    const db = await createTestDatabase();
    const rootDir = await createTempRepo();

    await writeMigrationFile(rootDir, "tools/sample-tool/migrations/20261204_01_create_tool.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      summary: "Create Sample Tool",
      operations: [
        {
          op: "create",
          on: "managed_tools",
          ifExists: "skip",
          data: {
            app: "devtools",
            slug: "sample-tool",
            name: "Sample Tool",
            description: "Run sample checks.",
            enabled: true,
            spec: makeSampleSpec(),
          },
        },
        {
          op: "update",
          on: "tool_content",
          set: { category: "json-tools", published_at: "2026-12-04T00:00:00.000Z" },
        },
      ],
    });

    await writeMigrationFile(rootDir, "tools/sample-tool/migrations/20261204_02_add_field_and_hi.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      summary: "Add sortKeys after indent and add Hindi translation",
      operations: [
        {
          op: "update",
          on: "spec",
          set: {
            "settings.fields.sortKeys": {
              kind: "toggle",
              label: "Sort keys",
              default: false,
            },
          },
          insertFieldAfter: { sortKeys: "indent" },
        },
        {
          op: "update",
          on: "translations",
          data: {
            hi: {
              status: "draft",
              messages: {
                "settings.sortKeys.label": "कुंजियाँ क्रमबद्ध करें",
                "runtime.runtimeHint": "{count, plural, one {# आइटम} other {# आइटम}} मिले।",
              },
            },
          },
        },
      ],
    });

    // 1. Dry-run validates the full chain and leaves DB untouched.
    const dryRun = await runToolMigrations(db, { rootDir, apply: false });
    expect(dryRun.applied.map((e) => e.status)).toEqual(["dry_run_ok", "dry_run_ok"]);
    expect((await db.query("SELECT tool_id FROM managed_tools")).rows).toEqual([]);
    expect((await db.query("SELECT id FROM tool_data_migrations")).rows).toEqual([]);

    // 2. Apply persists both migrations, preserves JSON field key order, and syncs English.
    const firstApply = await runToolMigrations(db, { rootDir, apply: true, appliedBy: "test:ci" });
    expect(firstApply.applied.map((e) => e.id)).toEqual([
      "sample-tool/20261204_01_create_tool.json",
      "sample-tool/20261204_02_add_field_and_hi.json",
    ]);

    const {
      rows: [toolRow],
    } = await db.query(
      "SELECT spec::text AS spec_text, translations, sort_order FROM managed_tools WHERE tool_id = $1",
      ["devtools.sample-tool"],
    );
    expect(toolRow.sort_order).toBe(0);
    // Verify key order preserved inside Postgres `json` text: indent -> sortKeys -> minify.
    const parsedSpec = JSON.parse(toolRow.spec_text);
    expect(Object.keys(parsedSpec.settings.fields)).toEqual(["indent", "sortKeys", "minify"]);
    expect(toolRow.translations.en.messages["settings.sortKeys.label"]).toBe("Sort keys");
    expect(toolRow.translations.hi.messages["settings.sortKeys.label"]).toBe("कुंजियाँ क्रमबद्ध करें");

    const {
      rows: [contentRow],
    } = await db.query("SELECT category, published_at FROM tool_content WHERE tool_id = $1", ["devtools.sample-tool"]);
    expect(contentRow.category).toBe("json-tools");
    expect(contentRow.published_at).toBeTruthy();

    // 3. Re-running apply is a no-op.
    const secondApply = await runToolMigrations(db, { rootDir, apply: true });
    expect(secondApply.applied).toEqual([]);
    expect(secondApply.skipped.length).toBe(2);

    // 4. Audit events were recorded.
    const { rows: auditRows } = await db.query("SELECT action, target_id FROM audit_events");
    expect(auditRows.length).toBe(2);
    expect(auditRows[0].action).toBe("tool.data-migration-apply");

    await db.close();
  });

  test("rejects modified already-applied migration via SHA-256 checksum", async () => {
    const db = await createTestDatabase();
    const rootDir = await createTempRepo();
    const file = await writeMigrationFile(rootDir, "tools/sample-tool/migrations/20261204_01_create.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [
        {
          op: "create",
          on: "managed_tools",
          data: {
            app: "devtools",
            slug: "sample-tool",
            name: "Sample Tool",
            description: "Original description.",
            spec: makeSampleSpec(),
          },
        },
      ],
    });

    await runToolMigrations(db, { rootDir, apply: true });

    // Tamper with the already-applied file.
    await writeFile(file, (await readFile(file, "utf8")).replace("Original description.", "Edited history!"), "utf8");

    await expect(runToolMigrations(db, { rootDir, apply: true })).rejects.toThrow(/Checksum mismatch/);
    await db.close();
  });

  test("preserves migration history when a managed_tools row is deleted", async () => {
    const db = await createTestDatabase();
    const rootDir = await createTempRepo();
    await writeMigrationFile(rootDir, "tools/sample-tool/migrations/20261204_01_create.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [
        {
          op: "create",
          on: "managed_tools",
          data: {
            app: "devtools",
            slug: "sample-tool",
            name: "Sample Tool",
            description: "Temp tool.",
            spec: makeSampleSpec(),
          },
        },
      ],
    });

    await runToolMigrations(db, { rootDir, apply: true });
    await db.query("DELETE FROM managed_tools WHERE tool_id = $1", ["devtools.sample-tool"]);

    const rerun = await runToolMigrations(db, { rootDir, apply: true });
    expect(rerun.applied).toEqual([]);
    expect((await db.query("SELECT tool_id FROM managed_tools")).rows).toEqual([]);
    await db.close();
  });

  test("protects Admin edits via when guards, spec_draft conflict check, ICU validation, and system_limits", async () => {
    const db = await createTestDatabase();
    const rootDir = await createTempRepo();

    // Seed tool with custom Admin description and an unpublished spec_draft.
    const spec = makeSampleSpec();
    await writeMigrationFile(rootDir, "tools/sample-tool/migrations/20261204_01_create.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [
        {
          op: "create",
          on: "managed_tools",
          data: {
            app: "devtools",
            slug: "sample-tool",
            name: "Sample Tool",
            description: "Custom admin description.",
            enabled: true,
            spec,
            spec_draft: spec,
          },
        },
      ],
    });
    await runToolMigrations(db, { rootDir, apply: true });

    // 1. Guarded update skips when DB description does not match `when`.
    await writeMigrationFile(rootDir, "tools/sample-tool/migrations/20261204_02_guarded_desc.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [
        {
          op: "update",
          on: "managed_tools",
          set: { description: "Shipped v2 description." },
          when: { description: "Old shipped description." },
        },
      ],
    });
    const guarded = await runToolMigrations(db, { rootDir, apply: true });
    expect(guarded.applied[0].operations[0].status).toBe("skipped");
    const {
      rows: [afterGuard],
    } = await db.query("SELECT description FROM managed_tools WHERE tool_id = $1", ["devtools.sample-tool"]);
    expect(afterGuard.description).toBe("Custom admin description.");

    // 2. Live spec update is blocked when spec_draft IS NOT NULL unless --allow-dirty-draft.
    const specFile = await writeMigrationFile(rootDir, "tools/sample-tool/migrations/20261204_03_spec_change.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [
        {
          op: "update",
          on: "spec",
          set: { "labels.ready": "All done." },
        },
      ],
    });
    await expect(runToolMigrations(db, { rootDir, apply: true })).rejects.toThrow(/unpublished spec_draft exists/);

    // Allowed with --allow-dirty-draft.
    const allowed = await runToolMigrations(db, { rootDir, apply: true, allowDirtyDraft: true });
    expect(allowed.applied[0].id).toBe("sample-tool/20261204_03_spec_change.json");

    // 3. Rejects invalid ICU placeholders and rolls back cleanly.
    const badIcuFile = await writeMigrationFile(rootDir, "tools/sample-tool/migrations/20261204_04_bad_icu.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [
        {
          op: "update",
          on: "translations",
          data: {
            hi: {
              status: "draft",
              messages: { "runtime.runtimeHint": "Missing count placeholder" },
            },
          },
        },
      ],
    });
    await expect(runToolMigrations(db, { rootDir, apply: true })).rejects.toThrow(/Keep the same placeholders/);
    await rm(badIcuFile);

    // 4. Blocks deleting "en" translations while enabled.
    const delEnFile = await writeMigrationFile(rootDir, "tools/sample-tool/migrations/20261204_05_del_en.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [{ op: "delete", on: "translations", locales: ["en"] }],
    });
    await expect(runToolMigrations(db, { rootDir, apply: true })).rejects.toThrow(
      /Cannot delete "en" translations while the tool is enabled/,
    );
    await rm(delEnFile);

    // 5. Rejects spec exceeding system_limits (`max_editable_text_chars` = 100000 in test DB).
    const overLimitFile = await writeMigrationFile(rootDir, "tools/sample-tool/migrations/20261204_06_limit.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [
        { op: "delete", on: "spec_draft" },
        { op: "update", on: "spec", set: { "input.maxLength": 200_000 } },
      ],
    });
    await expect(runToolMigrations(db, { rootDir, apply: true })).rejects.toThrow(/exceeds max_editable_text_chars/);
    // Ensure delete spec_draft rolled back when the second op failed!
    const {
      rows: [afterRollback],
    } = await db.query("SELECT spec_draft FROM managed_tools WHERE tool_id = $1", ["devtools.sample-tool"]);
    expect(afterRollback.spec_draft).not.toBeNull();
    await rm(overLimitFile);
    expect(specFile).toBeTruthy();

    await db.close();
  });

  test("executes cross-tool .mjs migrations in a transaction and rolls back on failure", async () => {
    const db = await createTestDatabase();
    const rootDir = await createTempRepo();

    await writeMigrationFile(rootDir, "tools/sample-tool/migrations/20261204_01_create.json", {
      version: 1,
      tool_id: "devtools.sample-tool",
      operations: [
        {
          op: "create",
          on: "managed_tools",
          data: {
            app: "devtools",
            slug: "sample-tool",
            name: "Sample Tool",
            description: "Initial.",
            spec: makeSampleSpec(),
          },
        },
      ],
    });
    await runToolMigrations(db, { rootDir, apply: true });

    // Failing .mjs rolls back completely.
    const failingMjs = await writeMigrationFile(
      rootDir,
      "tools/_migrations/20261205_01_fail_global.mjs",
      `export const scope = "global";
export const summary = "Should roll back";
export async function up({ tx }) {
  await tx.query("UPDATE managed_tools SET description = 'Half-written' WHERE tool_id = 'devtools.sample-tool'");
  throw new Error("boom");
}
`,
    );
    const dryPending = await runToolMigrations(db, { rootDir, apply: false });
    expect(dryPending.applied[0].status).toBe("dry_run_pending_mjs");

    await expect(runToolMigrations(db, { rootDir, apply: true })).rejects.toThrow(/boom/);
    const {
      rows: [afterFail],
    } = await db.query("SELECT description FROM managed_tools WHERE tool_id = $1", ["devtools.sample-tool"]);
    expect(afterFail.description).toBe("Initial.");
    await rm(failingMjs);

    // Succeeding .mjs records scope='global', tool_id=NULL.
    await writeMigrationFile(
      rootDir,
      "tools/_migrations/20261205_02_global_ok.mjs",
      `export const scope = "global";
export const summary = "Update spec via helper";
export async function up({ helpers }) {
  const tool = await helpers.getToolForUpdate("devtools.sample-tool");
  await helpers.saveValidatedSpec("devtools.sample-tool", {
    ...tool.spec,
    labels: { ...tool.spec.labels, ready: "Updated globally." },
  });
}
`,
    );
    const okRun = await runToolMigrations(db, { rootDir, apply: true });
    expect(okRun.applied[0].scope).toBe("global");
    expect(okRun.applied[0].toolId).toBeNull();
    const {
      rows: [afterOk],
    } = await db.query("SELECT spec, translations FROM managed_tools WHERE tool_id = $1", ["devtools.sample-tool"]);
    expect(afterOk.spec.labels.ready).toBe("Updated globally.");
    expect(afterOk.translations.en.messages["labels.ready"]).toBe("Updated globally.");

    await db.close();
  });

  test("patch helper supports inserting a settings field at the very start via null anchor", () => {
    const spec = makeSampleSpec();
    const patched = applySpecPatch(spec, {
      set: {
        "settings.fields.firstField": { kind: "toggle", label: "First", default: true },
      },
      insertFieldAfter: { firstField: null },
    });
    expect(Object.keys(patched.settings.fields)).toEqual(["firstField", "indent", "minify"]);
  });

  test("supports --tool filter, spec_draft staging, translations replace, and enforces immutable slug trigger", async () => {
    const db = await createTestDatabase();
    const rootDir = await createTempRepo();

    await writeMigrationFile(rootDir, "tools/tool-a/migrations/20261204_01_create_a.json", {
      version: 1,
      tool_id: "devtools.tool-a",
      operations: [
        {
          op: "create",
          on: "managed_tools",
          data: {
            app: "devtools",
            slug: "tool-a",
            name: "Tool A",
            description: "Tool A desc.",
            spec: makeSampleSpec("devtools.tool-a"),
          },
        },
      ],
    });
    await writeMigrationFile(rootDir, "tools/tool-b/migrations/20261204_02_create_b.json", {
      version: 1,
      tool_id: "devtools.tool-b",
      operations: [
        {
          op: "create",
          on: "managed_tools",
          data: {
            app: "devtools",
            slug: "tool-b",
            name: "Tool B",
            description: "Tool B desc.",
            spec: makeSampleSpec("devtools.tool-b"),
          },
        },
      ],
    });

    // --tool filter applies only tool-a.
    const onlyA = await runToolMigrations(db, { rootDir, apply: true, toolFilter: "tool-a" });
    expect(onlyA.applied.map((e) => e.id)).toEqual(["tool-a/20261204_01_create_a.json"]);
    expect((await db.query("SELECT tool_id FROM managed_tools")).rows.map((r) => r.tool_id)).toEqual([
      "devtools.tool-a",
    ]);

    // Stage a spec_draft update without touching live spec, and replace one locale while keeping en intact.
    await writeMigrationFile(rootDir, "tools/tool-a/migrations/20261204_03_stage_draft_and_replace_es.json", {
      version: 1,
      tool_id: "devtools.tool-a",
      operations: [
        {
          op: "update",
          on: "spec_draft",
          set: { "labels.ready": "Staged draft ready." },
        },
        {
          op: "replace",
          on: "translations",
          data: {
            es: {
              status: "draft",
              messages: { name: "Herramienta A" },
            },
          },
        },
      ],
    });
    await runToolMigrations(db, { rootDir, apply: true, toolFilter: "devtools.tool-a" });

    const {
      rows: [aRow],
    } = await db.query("SELECT spec, spec_draft, translations FROM managed_tools WHERE tool_id = $1", [
      "devtools.tool-a",
    ]);
    expect(aRow.spec.labels.ready).toBe("Result is ready.");
    expect(aRow.spec_draft.labels.ready).toBe("Staged draft ready.");
    expect(aRow.translations.es.messages.name).toBe("Herramienta A");
    expect(aRow.translations.en.status).toBe("published");

    // Attempting to mutate an already-set slug hits Postgres's immutable slug trigger and rolls back.
    await writeMigrationFile(rootDir, "tools/tool-a/migrations/20261204_04_bad_slug.json", {
      version: 1,
      tool_id: "devtools.tool-a",
      operations: [{ op: "update", on: "managed_tools", set: { slug: "renamed-a" } }],
    });
    await expect(runToolMigrations(db, { rootDir, apply: true, toolFilter: "tool-a" })).rejects.toThrow(
      /Tool slug is immutable after setup/,
    );

    await db.close();
  });
});

describe("downloaders tools", () => {
  const teraboxMigrationUrl = new URL("../tools/terabox/migrations/20261228_01_create_terabox.json", import.meta.url);

  test("tools/terabox migration is discovered, targets downloaders.terabox, and creates its row with a valid framework spec", async () => {
    const rootDir = await createTempRepo();
    await writeMigrationFile(
      rootDir,
      "tools/terabox/migrations/20261228_01_create_terabox.json",
      await readFile(teraboxMigrationUrl, "utf8"),
    );

    const found = await discoverToolMigrations(rootDir);
    expect(found.map(({ id, owner, toolId }) => ({ id, owner, toolId }))).toEqual([
      { id: "terabox/20261228_01_create_terabox.json", owner: "terabox", toolId: "downloaders.terabox" },
    ]);

    const db = await createTestDatabase();
    await runToolMigrations(db, { rootDir, apply: true, appliedBy: "test:ci" });
    const {
      rows: [row],
    } = await db.query("SELECT tool_id, app, slug, enabled, archived, spec, translations FROM managed_tools");
    expect(row).toMatchObject({
      tool_id: "downloaders.terabox",
      app: "downloaders",
      slug: "terabox",
      enabled: true,
      archived: false,
    });
    // The stored spec is the framework's own: valid, in the downloaders family, with its English source synced.
    const parsed = parseToolSpec(row.spec);
    expect(parsed.ok, parsed.ok ? "" : parsed.issues.join("\n")).toBe(true);
    expect(parsed.spec).toMatchObject({ app: "downloaders", category: "cloud-storage-downloaders" });
    expect(row.translations.en.messages.name).toBe("TeraBox Downloader & Viewer");
    await db.close();
  });

  test("a downloaders tool_id must still target its tools/<key> folder", async () => {
    const rootDir = await createTempRepo();
    await writeMigrationFile(rootDir, "tools/terabox/migrations/20261228_01_wrong.json", {
      version: 1,
      tool_id: "downloaders.other",
      operations: [{ op: "delete", on: "spec_draft" }],
    });
    await expect(discoverToolMigrations(rootDir)).rejects.toThrow(/must target "terabox"/);
    const unknownApp = { version: 1, tool_id: "unknown.terabox", operations: [{ op: "delete", on: "spec_draft" }] };
    expect(parseToolJsonMigration(unknownApp).ok).toBe(false);
  });
});

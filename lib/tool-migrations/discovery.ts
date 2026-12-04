import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { parseToolJsonMigration, type ToolJsonMigration } from "./schema.ts";

export const MIGRATION_FILENAME_PATTERN = /^(\d{8}_\d{2})_[a-z0-9]+(?:[_-][a-z0-9]+)*\.(json|mjs)$/;

export type MigrationScope = "tool" | "global";
export type MigrationFormat = "json" | "mjs";

export type DiscoveredMigration = {
  /** Stable tracking ID stored in `tool_data_migrations.id`, e.g. `json-viewer/20261204_01_add_sort_keys.json`. */
  id: string;
  scope: MigrationScope;
  /** Folder owner (`<definition-key>`, `"paperwork"`, or `"_migrations"`). */
  owner: string;
  filename: string;
  prefix: string;
  format: MigrationFormat;
  filePath: string;
  checksum: string;
  /** Parsed JSON migration when `format === "json"`, undefined for `.mjs`. */
  parsed?: ToolJsonMigration;
  /** Tool ID known statically for JSON migrations; resolved from module export for `.mjs`. */
  toolId: string | null;
  summary: string | null;
};

export function computeChecksum(rawUtf8: string): string {
  const normalized = rawUtf8.replaceAll("\r\n", "\n");
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

function validateJsonOwnerMatch(owner: string, scope: MigrationScope, toolId: string, filePath: string): void {
  if (scope === "global") {
    throw new Error(
      `Global folder tools/_migrations/ only supports .mjs cross-tool migrations; found JSON migration ${filePath}.`,
    );
  }
  if (owner === "paperwork") {
    if (!toolId.startsWith("paperwork.")) {
      throw new Error(
        `Migration ${filePath} lives in app/paperwork/migrations/ so tool_id must start with "paperwork." (got "${toolId}").`,
      );
    }
    return;
  }
  const key = toolId.split(".")[1];
  if (key !== owner) {
    throw new Error(
      `Migration ${filePath} lives in tools/${owner}/migrations/ so tool_id must target "${owner}" (got "${toolId}").`,
    );
  }
}

async function scanDirectory(
  directory: string,
  owner: string,
  scope: MigrationScope,
  results: DiscoveredMigration[],
): Promise<void> {
  if (!existsSync(directory)) return;
  const entries = await readdir(directory, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name === ".DS_Store") continue;
    const fullPath = path.join(directory, entry.name);
    if (!entry.isFile()) {
      throw new Error(`Unexpected non-file entry in migration directory: ${fullPath}`);
    }
    const match = MIGRATION_FILENAME_PATTERN.exec(entry.name);
    if (!match) {
      throw new Error(
        `Invalid migration filename "${entry.name}" in ${directory}. Expected YYYYMMDD_NN_<slug>.(json|mjs).`,
      );
    }

    const prefix = match[1]!;
    const format = match[2] as MigrationFormat;
    const raw = await readFile(fullPath, "utf8");
    const checksum = computeChecksum(raw);
    const id = `${owner}/${entry.name}`;

    if (format === "json") {
      if (scope === "global") {
        validateJsonOwnerMatch(owner, scope, "", fullPath);
      }
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Invalid JSON in ${id}: ${message}`);
      }
      const parsed = parseToolJsonMigration(json);
      if (!parsed.ok) {
        throw new Error(`Invalid migration schema in ${id}:\n  - ${parsed.issues.join("\n  - ")}`);
      }
      validateJsonOwnerMatch(owner, scope, parsed.migration.tool_id, fullPath);
      results.push({
        id,
        scope,
        owner,
        filename: entry.name,
        prefix,
        format,
        filePath: fullPath,
        checksum,
        parsed: parsed.migration,
        toolId: parsed.migration.tool_id,
        summary: parsed.migration.summary ?? null,
      });
    } else {
      results.push({
        id,
        scope,
        owner,
        filename: entry.name,
        prefix,
        format,
        filePath: fullPath,
        checksum,
        toolId: null,
        summary: null,
      });
    }
  }
}

/**
 * Discovers all tool and cross-tool data migrations under `rootDir` and returns them sorted
 * chronologically by `(filename prefix, filename, id)`.
 */
export async function discoverToolMigrations(rootDir: string): Promise<DiscoveredMigration[]> {
  const results: DiscoveredMigration[] = [];
  const toolsDir = path.join(rootDir, "tools");

  if (existsSync(toolsDir)) {
    const entries = await readdir(toolsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (entry.name === "_migrations") {
        await scanDirectory(path.join(toolsDir, "_migrations"), "_migrations", "global", results);
        continue;
      }
      const migrationsDir = path.join(toolsDir, entry.name, "migrations");
      await scanDirectory(migrationsDir, entry.name, "tool", results);
    }
  }

  const paperworkMigrationsDir = path.join(rootDir, "app", "paperwork", "migrations");
  await scanDirectory(paperworkMigrationsDir, "paperwork", "tool", results);

  results.sort(
    (a, b) =>
      a.prefix.localeCompare(b.prefix) || a.filename.localeCompare(b.filename) || a.id.localeCompare(b.id),
  );

  return results;
}

/**
 * Matches a `--tool <tool_id|definition_key>` filter against a discovered migration.
 */
export function matchesToolFilter(migration: DiscoveredMigration, filter: string): boolean {
  if (migration.scope === "global") return false;
  if (migration.toolId === filter) return true;
  if (migration.owner === filter) return true;
  if (migration.toolId && migration.toolId.split(".")[1] === filter) return true;
  return false;
}

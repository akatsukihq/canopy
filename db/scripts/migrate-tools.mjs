import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";

import { runToolMigrations } from "../../lib/tool-migrations/runner.ts";

const usage =
  "Usage: pnpm db:migrate:tools [--dry-run | --apply] [--env local|process|<name>] [--tool <tool_id|definition_key>] [--allow-dirty-draft]";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "dry-run": { type: "boolean", default: false },
    apply: { type: "boolean", default: false },
    env: { type: "string", default: process.env.NODE_ENV === "production" ? "process" : "local" },
    tool: { type: "string" },
    "allow-dirty-draft": { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(usage);
  process.exit(0);
}
if (positionals.length > 0) throw new Error(usage);
if (values["dry-run"] && values.apply) {
  throw new Error("Choose either --dry-run or --apply, not both.");
}
if (!/^[a-z][a-z0-9-]*$/.test(values.env)) throw new Error(usage);

const apply = values.apply;

// Match db/scripts/migrate.mjs env loading semantics exactly.
if (values.env === "process") {
  // Nothing to load.
} else if (values.env === "local") {
  const { config: loadEnv } = await import("dotenv");
  for (const file of [".env.local", ".env"]) {
    loadEnv({ path: new URL(`../../${file}`, import.meta.url), override: false, quiet: true });
  }
} else {
  const { config: loadEnv } = await import("dotenv");
  const envPath = new URL(`../../.env.${values.env}`, import.meta.url);
  if (!existsSync(envPath)) throw new Error(`Missing env file: .env.${values.env}`);
  loadEnv({ path: envPath, override: true, quiet: true });
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error(`DATABASE_URL is required (env: ${values.env})`);

const target = URL.canParse(databaseUrl) ? new URL(databaseUrl) : null;
const modeLabel = apply ? "APPLY" : "DRY-RUN";
console.log(
  `[${modeLabel}] Env ${values.env}: ${target ? `${target.hostname}${target.pathname}` : "database"}${values.tool ? ` (tool: ${values.tool})` : ""}`,
);

const rootDir = fileURLToPath(new URL("../../", import.meta.url));
const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 30_000 });

try {
  await client.connect();
  const result = await runToolMigrations(client, {
    rootDir,
    apply,
    toolFilter: values.tool,
    allowDirtyDraft: values["allow-dirty-draft"],
    appliedBy: process.env.USER ? `cli:${process.env.USER}` : "cli:migrate-tools",
  });

  if (result.applied.length === 0) {
    console.log(`No pending tool data migrations (${result.skipped.length} already applied).`);
  } else {
    for (const entry of result.applied) {
      const label =
        entry.status === "applied"
          ? "APPLIED"
          : entry.status === "dry_run_pending_mjs"
            ? "PENDING (.mjs)"
            : "VALID (dry-run)";
      console.log(`  [${label}] ${entry.id}${entry.summary ? ` — ${entry.summary}` : ""} (${entry.durationMs}ms)`);
      for (const op of entry.operations) {
        console.log(`      - ${op.op} ${op.on}: ${op.status} (${op.detail})`);
      }
    }
    if (apply) {
      console.log(
        `Applied ${result.applied.length} tool data migration(s) (${result.skipped.length} skipped). Restart running application instances to refresh the in-memory tool catalog.`,
      );
    } else {
      console.log(
        `Dry-run complete: ${result.applied.length} pending, ${result.skipped.length} already applied. Re-run with --apply to persist changes.`,
      );
    }
  }
} finally {
  await client.end();
}

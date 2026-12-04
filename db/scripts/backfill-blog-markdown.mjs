import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import { renderBlogMarkdown } from "../../lib/blog/document.ts";

const usage =
  "Usage: node db/scripts/backfill-blog-markdown.mjs [--dry-run] [--env local|process|<name>] [--batch-size <1-500>]";

export async function backfillBlogMarkdown(client, { dryRun = false, batchSize = 100 } = {}) {
  const limit = Number.isSafeInteger(batchSize) && batchSize >= 1 && batchSize <= 500 ? batchSize : 100;
  let lastId = "";
  let scanned = 0;
  let updated = 0;

  while (true) {
    const { rows } = await client.query(
      `SELECT p.id, p.slug, p.published_revision_id, r.document
         FROM blog_posts p
         INNER JOIN blog_revisions r
           ON r.id = p.published_revision_id AND r.post_id = p.id
        WHERE p.published_revision_id IS NOT NULL
          AND p.trashed_at IS NULL
          AND p.published_markdown IS NULL
          AND p.id > $1
        ORDER BY p.id ASC
        LIMIT $2`,
      [lastId, limit],
    );
    if (!rows.length) break;

    for (const row of rows) {
      lastId = row.id;
      scanned++;
      const markdown = renderBlogMarkdown(row.document);
      if (dryRun) {
        updated++;
        continue;
      }
      // Guard on published_revision_id and NULL so concurrent republishes are never overwritten.
      const res = await client.query(
        `UPDATE blog_posts
            SET published_markdown = $1
          WHERE id = $2
            AND published_revision_id = $3
            AND trashed_at IS NULL
            AND published_markdown IS NULL`,
        [markdown, row.id, row.published_revision_id],
      );
      updated += res.rowCount ?? 0;
    }

    if (rows.length < limit) break;
  }

  return { scanned, updated, dryRun };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean", default: false },
      env: { type: "string", default: process.env.NODE_ENV === "production" ? "process" : "local" },
      "batch-size": { type: "string", default: "100" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    console.log(usage);
    process.exit(0);
  }
  if (positionals.length > 0 || !/^[a-z][a-z0-9-]*$/.test(values.env)) throw new Error(usage);
  const batchSize = Number.parseInt(values["batch-size"], 10);
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 500) throw new Error(usage);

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
  const modeLabel = values["dry-run"] ? "DRY-RUN" : "APPLY";
  console.log(`[${modeLabel}] Env ${values.env}: ${target ? `${target.hostname}${target.pathname}` : "database"}`);

  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 30_000 });
  try {
    await client.connect();
    const result = await backfillBlogMarkdown(client, { dryRun: values["dry-run"], batchSize });
    console.log(
      values["dry-run"]
        ? `Dry run complete: ${result.scanned} published post(s) need published_markdown backfill.`
        : `Backfill complete: populated published_markdown for ${result.updated} of ${result.scanned} scanned post(s).`,
    );
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

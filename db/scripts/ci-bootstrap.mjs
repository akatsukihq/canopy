/**
 * Bootstraps an ephemeral PostgreSQL database for CI verification:
 *   1. Runs every SQL migration folder under `db/migration/` in sorted order.
 *   2. Before `0009-tool-spec`, inserts stub `managed_tools` rows for every tool
 *      in `0009-tool-spec/0002_backfill_tool_specs.sql` (`ON CONFLICT DO NOTHING`)
 *      so all 163 tool specs backfill cleanly without copying a production DB.
 *
 * Requires `DATABASE_URL` in the process environment. Never targets local `.env` files.
 */
import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required in the process environment for CI database bootstrap.");
}

const migrationRoot = new URL("../migration/", import.meta.url);
const folders = (await readdir(migrationRoot, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 30_000 });

async function seedMissingToolStubs(dbClient) {
  const backfillUrl = new URL("0009-tool-spec/0002_backfill_tool_specs.sql", migrationRoot);
  const backfillSql = await readFile(backfillUrl, "utf8");
  const pattern =
    /UPDATE managed_tools SET spec = \$spec\$([\s\S]*?)\$spec\$::json, updated_at = now\(\)\s+WHERE tool_id = '([^']+)'/g;

  const { rows: maxRows } = await dbClient.query(
    "SELECT app, COALESCE(MAX(sort_order), -1)::integer AS max_order FROM managed_tools GROUP BY app",
  );
  const nextOrder = { devtools: 0, media: 0, paperwork: 0, pdf: 0, design: 0 };
  for (const row of maxRows) {
    nextOrder[row.app] = Number(row.max_order) + 1;
  }

  let inserted = 0;
  for (const match of backfillSql.matchAll(pattern)) {
    const spec = JSON.parse(match[1]);
    const toolId = match[2];
    const app = spec.app;
    const slug = spec.slug ?? toolId.split(".")[1];
    const sortOrder = nextOrder[app] ?? 0;
    const result = await dbClient.query(
      `INSERT INTO managed_tools (tool_id, app, slug, name, description, sort_order, enabled, archived)
       VALUES ($1, $2, $3, $4, $5, $6, true, false)
       ON CONFLICT (tool_id) DO NOTHING`,
      [toolId, app, slug, spec.name, spec.description, sortOrder],
    );
    if (result.rowCount) {
      nextOrder[app] = sortOrder + 1;
      inserted += 1;
    }
  }
  console.log(`Seeded ${inserted} missing managed_tools stubs for 0009-tool-spec backfill.`);
}

try {
  await client.connect();
  const cloudName = (process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME || "ci").trim();
  await client.query("SELECT set_config('canopy.cloudinary_cloud_name', $1, false)", [cloudName]);

  for (const folder of folders) {
    if (folder === "0009-tool-spec") {
      await seedMissingToolStubs(client);
    }
    const directory = new URL(`${folder}/`, migrationRoot);
    const files = (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
      .map((entry) => entry.name)
      .sort();

    for (const file of files) {
      const sql = await readFile(new URL(encodeURIComponent(file), directory), "utf8");
      await client.query(sql);
      console.log(`Applied ${folder}/${file}`);
    }
  }

  const {
    rows: [{ total, with_spec }],
  } = await client.query("SELECT COUNT(*)::integer AS total, COUNT(spec)::integer AS with_spec FROM managed_tools");
  console.log(`CI database ready: ${total} managed_tools (${with_spec} with specs).`);
} finally {
  await client.end();
}

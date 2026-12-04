# Tool data migrations

Creates the `tool_data_migrations` tracking table for colocated per-tool and cross-tool data updates (`pnpm db:migrate:tools`).

Apply once per environment before running `pnpm db:migrate:tools`:

```sh
pnpm db:migrate 0022-tool-data-migrations --env <name>
```

Then preview and apply pending tool data migrations:

```sh
pnpm db:migrate:tools --dry-run --env <name>
pnpm db:migrate:tools --apply --env <name>
```

Keep `db/migration/` strictly for schema DDL and cross-table structural backfills. Place single-tool updates in `tools/<definition-key>/migrations/YYYYMMDD_NN_<slug>.json` (or `.mjs`), Paperwork tool updates in `app/paperwork/migrations/`, and cross-tool updates in `tools/_migrations/YYYYMMDD_NN_<slug>.mjs`.

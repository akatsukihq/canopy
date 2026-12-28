# Downloaders family

Adds `downloaders` to the `managed_tools_app_check` constraint so downloader tools can have `managed_tools` rows. Idempotent.

Apply once per environment, then run the tool data migrations. They create the `downloaders.terabox` row and its spec from `tools/terabox/migrations/` and need the widened constraint:

```sh
pnpm db:migrate 0027-downloaders-family --env <name>
pnpm db:migrate:tools --apply --env <name>
```

# Tool saves

Creates `tool_saves` and `tool_save_reports` for persistent anonymous and signed-in tool snapshot saving, sharing, 30-day anonymous inactivity expiry, and abuse moderation.

Apply once per environment:

```sh
pnpm db:migrate 0024-tool-saves --env <name>
```

# Lessons Learned

- **Always use the latest non-deprecated packages**: Check for deprecation warnings during `pnpm add` and replace deprecated packages (e.g. `@opentelemetry/sdk-trace` instead of deprecated `@opentelemetry/sdk-trace-node`).
- **Always inspect installed package `.d.ts` before coding**: AI SDK v7 (`ai@7.x`) replaced `experimental_telemetry` with `telemetry` + typed `Telemetry` lifecycle hooks (`executeLanguageModelCall`, `executeTool`, `onLanguageModelCallEnd`, `onToolExecutionEnd`), and `@langfuse/tracing@6.x` supports `setLangfuseTracerProvider` for clean Sentry coexistence.
- **Follow global workflow rules (`~/.gemini/GEMINI.md`)**: Write plans to `tasks/todo.md` upfront, verify before done, and capture corrections in `tasks/lessons.md`.
- **Verify runtime hook ordering in SDKs, not just `.d.ts`**: In AI SDK v7, `onLanguageModelCallEnd` and `onToolExecutionEnd` fire *after* `executeLanguageModelCall` and `executeTool` return. Keep spans open across `start` → `execute` (via `otelContext.with`) → `end` (and close dangling spans in `onEnd`/`onAbort`/`onError`).
- **Scrub propagated trace metadata explicitly**: `@langfuse/otel`'s `mask` callback does not scrub individual `langfuse.trace.metadata.<key>` attributes set by `propagateAttributes`, so sanitize trace metadata before propagating.

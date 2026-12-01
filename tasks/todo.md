# Langfuse Dynamic Tracing Implementation Plan

## Goal
Implement production-grade, Sentry-safe, zero-hardcoding Langfuse tracing via OpenTelemetry (`@langfuse/otel`, `@langfuse/tracing`, `@opentelemetry/api`, `@opentelemetry/sdk-trace`) so every dynamic agent, subagent, pipeline stage, skill, custom tool, MCP server/tool, builtin tool, and LLM/image call is automatically traced with human-readable names and correlated with structured logs and Sentry.

## Checklist
- [x] Install latest non-deprecated packages (`@langfuse/otel`, `@langfuse/tracing`, `@opentelemetry/api`, `@opentelemetry/sdk-trace`) and document `.env.example` / `lib/config/config.ts`
- [x] Build `lib/observability/langfuse.ts` (isolated Sentry-safe TracerProvider, AsyncLocalStorage ContextManager, privacy `sanitizeLangfuseData` mask, human-readable dynamic naming helpers, `traceObservation`, AI SDK v7 `createLangfuseAITelemetry`, `activeTraceContext`, `flushLangfuse`)
- [x] Wire `initializeLangfuse()` in `instrumentation.ts` and automatic `traceId`/`spanId` correlation in `lib/observability/logger.ts`
- [x] Wire dynamic tracing into:
  - `lib/ai/providers/sdk.ts` (all `generateText`/`streamText` calls & tools via AI SDK v7 `telemetry`)
  - `lib/ai/providers/openai.ts` (`generateImage`)
  - `lib/assistant/runs.ts` (root run trace, dynamic stages, auxiliary, thread title, approval pause, finalize, finish, Sentry correlation, flush)
  - `lib/agents/compile.ts` (dynamic agent metadata, skills index & `load_skill`, pipeline stages, recursive delegated subagents, MCP connection spans)
  - `lib/agents/toolRuntime.ts`, `lib/agents/mcp.ts`, & `lib/agents/builtinTools.ts` (human-readable metadata for any custom HTTP/code tool, MCP server/tool, and builtin tool without leaking secrets)
  - `lib/blog/generationMedia.ts` & `lib/blog/assistantIntegration.ts` (media planning, cover/section image slot spans, auxiliary title label)
- [x] Write thorough tests (`tests/langfuse-tracing.test.mjs`) verifying:
  - No-op safety when unconfigured
  - Privacy/secret redaction (`sanitizeLangfuseData` + propagated trace metadata)
  - Dynamic human-readable naming with zero hardcoding (arbitrary agents, skills, custom tools, MCP tools, builtins)
  - End-to-end nested OpenTelemetry waterfall hierarchy via `InMemorySpanExporter` (parent → stage → LLM generation → tool → delegated subagent → nested generation)
  - Real AI SDK v7 `generateText` + `sdkOptions` multi-step tool execution nesting
  - Error status & dangling span cleanup on failure/abort
  - Automatic `traceId` / `spanId` log correlation in `logger.ts`
  - Dynamic `compileAgent`, `builtinTools`, and `customAITools` metadata propagation & `load_skill` enrichment
- [x] Run affected tests + new tracing tests + `tsc --noEmit` + Prettier + `git diff --check`
- [x] Document verification results below

## Review & Verification
- **Typecheck**: `./node_modules/.bin/tsc --noEmit` — passed (0 errors).
- **Tests**: `vitest run` across 10 test suites (`langfuse-tracing`, `logger`, `ai-client`, `ai-agents-runtime`, `ai-tools-runtime`, `ai-tool-connections`, `assistant-audit`, `assistant-approval`, `blog-agent-sections`, `blog-message-storage`) — **10 passed (10), 89 passed | 1 skipped**.
- **Formatting & diff hygiene**: Prettier formatted all modified files; `git diff --check` exited 0.
- **Key bugs caught during verification**:
  - AI SDK v7 calls `onLanguageModelCallEnd` / `onToolExecutionEnd` *after* `executeLanguageModelCall` / `executeTool` return; switched to manual `startObservation` + `otelContext.with` + `end()` in `on*End` (with `onEnd`/`onAbort`/`onError` safety cleanup) so usage/output/tool results attach before spans close and nested tools still inherit parent context.
  - `@langfuse/otel`'s `mask` covers `langfuse.observation.metadata.*` and exact `langfuse.trace.metadata`, but not propagated `langfuse.trace.metadata.*` keys; sanitized `params.metadata` inside `traceRun` before `propagateAttributes`.

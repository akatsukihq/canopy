/** Integration-scoped persistence and request-bound provider streaming. */
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  and,
  db,
  desc,
  eq,
  inArray,
  sql,
  assistantThreadsTable as threads,
  assistantRunsTable as runs,
  assistantMessagesTable as messages,
  assistantAttachmentsTable as attachments,
} from "../../db/index.ts";
import { AIClient } from "../ai/client.ts";
import { assistantModels, createAIClient } from "../config/integrations.ts";
import { effortLevels } from "../ai/models.ts";
import { getActiveSpan } from "@sentry/core";
import { AIError } from "../ai/errors.ts";
import { errorDetails, log, logError } from "../observability/logger.ts";
import {
  flushLangfuse,
  formatRunTraceName,
  humanizeName,
  recordToolExecution,
  recordTraceEvent,
  traceObservation,
  traceRun,
} from "../observability/langfuse.ts";
import { errorMessage } from "../../utils/errorMessage.ts";
import type { AIMessage, AIResult, AIToolCall } from "../ai/types.ts";
import type { AssistantStageRequest } from "./integration.ts";
import {
  ACTIVE_RUN_STATUSES,
  approvalView,
  clientActionView,
  privateExpiry,
  type AssistantThreads,
} from "./threads.ts";
import {
  AssistantError,
  assistantId,
  validateRunRequest,
  emptyAssistantResult,
  parseStoredRequest,
  parseStoredResult,
  parseMessageParts,
} from "./validation.ts";
import type { AssistantIntegration, AssistantTransaction, StoredRun, AuxiliaryResult } from "./integration.ts";
import { NEW_THREAD_TITLE } from "./types.ts";
import {
  appendNoteStep,
  applyApprovalDecisionToActivity,
  applyApprovalPauseToActivity,
  applyAssistantEventToActivity,
  applyClientActionPauseToActivity,
  applyClientActionResultsToActivity,
  finalizeRunningActivitySteps,
  isErrorToolOutput,
  parseActivitySteps,
  sanitizeActivityValue,
} from "./activity.ts";
import type {
  AssistantActivityStep,
  AssistantAttachment,
  AssistantMessagePart,
  AssistantProposal,
  AssistantRunRequest,
  AssistantEvent,
} from "./types.ts";

const MAX_CLIENT_ACTION_ITEM_BYTES = 64 * 1024;
const MAX_CLIENT_ACTION_TOTAL_BYTES = 128 * 1024;

export function createAssistantRuns(integration: AssistantIntegration, storage: AssistantThreads) {
  const { requireThread, requireAssistantClient, attachmentsForRun, attachmentView, runView, messageView } = storage;
  const active = (run: StoredRun) => ACTIVE_RUN_STATUSES.some((status) => status === run.status);
  const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const handlesOf = (run: StoredRun): string[] =>
    Array.isArray(run.continuation.handles)
      ? run.continuation.handles.filter((id): id is string => typeof id === "string")
      : [];

  async function authorizeRun(tx: AssistantTransaction, actor: string, id: string, edit = false) {
    assistantId.parse(id);
    const [candidate] = await tx
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.id, id),
          eq(runs.ownerId, actor),
          eq(runs.integrationKey, integration.key),
          sql`${runs.expiresAt} > now()`,
        ),
      );
    if (!candidate) throw new AssistantError("NOT_FOUND", "This private request is no longer available.", 404);
    if (candidate.threadId)
      await requireThread(tx, actor, candidate.resourceId, candidate.threadId, {
        edit,
        operation: candidate.operation,
        forUpdate: true,
      });
    else await integration.authorize(tx, actor, candidate.resourceId, edit, candidate.operation);
    const [run] = await tx
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.id, id),
          eq(runs.ownerId, actor),
          eq(runs.integrationKey, integration.key),
          sql`${runs.expiresAt} > now()`,
        ),
      )
      .for("update");
    if (!run || run.continuation.cleared === true)
      throw new AssistantError("NOT_FOUND", "This private request is no longer available.", 404);
    return {
      ...run,
      request: parseStoredRequest(run.request),
      response: parseStoredResult(run.response),
    };
  }

  /** Reserve records once. No provider work or active-thread gate inside the transaction. */
  async function startRun(actor: string, input: unknown) {
    let request = validateRunRequest(input);
    const submissionHash = digest(request);
    const client = await requireAssistantClient();
    const caps = client.getCapabilities();
    if (request.model && request.model !== caps.model) {
      const { models } = await assistantModels();
      if (!models.some((model) => model.id === request.model))
        throw new AssistantError("VALIDATION", "That model is not available. Choose another model.");
    }
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([actor, integration.key, request.clientRequestId])},0))`,
      );
      const [existing] = await tx
        .select()
        .from(runs)
        .where(
          and(
            eq(runs.ownerId, actor),
            eq(runs.integrationKey, integration.key),
            eq(runs.clientRequestId, request.clientRequestId),
          ),
        );
      if (existing) {
        const authorized = await authorizeRun(tx, actor, existing.id);
        if (existing.continuation.submissionHash !== submissionHash)
          throw new AssistantError("CONFLICT", "This request ID was used for different content.", 409);
        const inputIds = authorized.request.attachmentIds ?? [];
        const referenceAttachments =
          request.references?.length && inputIds.length
            ? await tx
                .select()
                .from(attachments)
                .where(
                  and(
                    inArray(attachments.id, inputIds),
                    eq(attachments.ownerId, actor),
                    eq(attachments.threadId, authorized.threadId!),
                  ),
                )
            : [];
        return { run: authorized, fresh: false, attachments: referenceAttachments.map((file) => attachmentView(file)) };
      }
      const [thread] = request.threadId
        ? await tx
            .select()
            .from(threads)
            .where(
              and(
                eq(threads.id, request.threadId),
                eq(threads.ownerId, actor),
                eq(threads.integrationKey, integration.key),
                request.resourceId === undefined ? undefined : eq(threads.resourceId, request.resourceId),
                sql`${threads.updatedAt} > now() - interval '30 days'`,
              ),
            )
            .for("update")
        : [];
      if (request.inputMessageId && !thread)
        throw new AssistantError("NOT_FOUND", "The original message is not in this thread.", 404);
      if (thread) request = { ...request, resourceId: thread.resourceId ?? undefined };
      request = integration.validateRequest(request);
      const operation = integration.operation(request);
      if (operation.structuredOutput && !caps.structuredOutput)
        throw new AssistantError("CAPABILITY", "This provider cannot produce structured results.");
      await integration.authorize(tx, actor, request.resourceId ?? null, true, request.operation);
      const resourceId = (await integration.reserveResource?.(tx, actor, request)) ?? request.resourceId ?? null;
      if (resourceId !== (request.resourceId ?? null))
        await integration.authorize(tx, actor, resourceId, true, request.operation);
      const existingThread = thread?.resourceId === resourceId ? thread : undefined;
      const threadId = existingThread?.id ?? randomUUID();
      let settings = request.settings ?? {};
      let firstMessage = !existingThread;
      if (existingThread) {
        const { composerDraft: _, composerState: __, ...saved } = existingThread.settings;
        settings = { ...integration.validateSettings(saved), ...settings };
        if (!request.inputMessageId) {
          const [priorMessage] = await tx
            .select({ id: messages.id })
            .from(messages)
            .where(and(eq(messages.threadId, threadId), eq(messages.role, "user")))
            .limit(1);
          const [firstRun] = priorMessage
            ? []
            : await tx.select({ id: runs.id }).from(runs).where(eq(runs.threadId, threadId)).limit(1);
          firstMessage = !priorMessage && !firstRun;
        }
      } else {
        settings = { ...integration.defaultSettings, ...integration.validateSettings(settings) };
        await tx.insert(threads).values({
          id: threadId,
          resourceId,
          integrationKey: integration.key,
          ownerId: actor,
          type: operation.threadType,
          title: NEW_THREAD_TITLE,
          settings,
        });
      }
      if (settings.webSearch && !caps.webSearch)
        throw new AssistantError("CAPABILITY", "The selected provider does not support source searches.");
      if (settings.images && !caps.imageGeneration)
        throw new AssistantError("CAPABILITY", "The selected provider cannot generate images.");
      let effective: AssistantRunRequest = {
        ...request,
        schemaVersion: 1,
        resourceId: resourceId ?? undefined,
        threadId,
        settings,
      };
      let inputMessageId = request.inputMessageId;
      if (inputMessageId) {
        const [original] = await tx
          .select()
          .from(messages)
          .where(and(eq(messages.id, inputMessageId), eq(messages.threadId, threadId), eq(messages.role, "user")));
        const [originalRun] = await tx
          .select()
          .from(runs)
          .where(and(eq(runs.inputMessageId, inputMessageId), eq(runs.threadId, threadId), eq(runs.ownerId, actor)))
          .orderBy(desc(runs.createdAt))
          .limit(1);
        if (!original || !originalRun || originalRun.operation !== request.operation)
          throw new AssistantError("NOT_FOUND", "The original message is not in this thread.", 404);
        // A retry keeps its question but runs on the model and effort picked now.
        const { model: _model, effort: _effort, ...asked } = parseStoredRequest(originalRun.request);
        effective = {
          ...integration.retryRequest(asked, { ...request, settings }),
          ...(request.model ? { model: request.model } : {}),
          ...(request.effort ? { effort: request.effort } : {}),
        };
        effective = integration.validateRequest({
          ...effective,
          schemaVersion: 1,
          resourceId: resourceId ?? undefined,
          threadId,
        });
        // A retry becomes the shown answer: the newest variant wins once no choice is pinned.
        await tx
          .update(messages)
          .set({ meta: sql`${messages.meta} - 'activeRunId'` })
          .where(eq(messages.id, inputMessageId));
      }
      const selected = await attachmentsForRun(
        tx,
        actor,
        threadId,
        client.provider,
        effective.attachmentIds ?? [],
        inputMessageId,
        operation.executionMode === "standalone",
      );
      const referenceAttachments = effective.references?.length
        ? await tx
            .insert(attachments)
            .values(
              effective.references.map((url) => ({
                id: randomUUID(),
                threadId,
                ownerId: actor,
                type: "link",
                label: new URL(url).hostname,
                data: { url },
                status: "ready" as const,
              })),
            )
            .returning()
        : [];
      if (referenceAttachments.length)
        effective = {
          ...effective,
          attachmentIds: [...(effective.attachmentIds ?? []), ...referenceAttachments.map((file) => file.id)],
          references: [],
        };
      selected.push(...referenceAttachments);
      if (selected.some((file) => file.type === "file") && !caps.images)
        throw new AssistantError("CAPABILITY", "The selected provider cannot read images.");
      if (operation.executionMode === "standalone" || selected.some((file) => file.type === "artifact")) {
        const bytes = new TextEncoder().encode(
          JSON.stringify({ request: effective, inputs: selected.map((file) => file.data) }),
        ).length;
        if (bytes > 1024 * 1024)
          throw new AssistantError(
            "VALIDATION",
            "The combined context and attachments exceed 1 MiB. Remove an input or shorten the context.",
          );
      }
      if (!inputMessageId && operation.executionMode === "conversational") {
        inputMessageId = randomUUID();
        const parts: AssistantMessagePart[] = [
          { type: "text", text: request.message },
          ...selected.map((file) => ({ type: "attachment" as const, attachmentId: file.id })),
        ];
        await tx.insert(messages).values({ id: inputMessageId, threadId, role: "user", parts, meta: {} });
        const boundInputs = selected.filter((file) => file.type !== "artifact");
        if (boundInputs.length)
          await tx
            .update(attachments)
            .set({ messageId: inputMessageId, updatedAt: new Date() })
            .where(
              inArray(
                attachments.id,
                boundInputs.map((file) => file.id),
              ),
            );
      }
      const assistantMessageId = operation.executionMode === "standalone" ? null : randomUUID();
      const [run] = await tx
        .insert(runs)
        .values({
          id: randomUUID(),
          threadId,
          resourceId,
          integrationKey: integration.key,
          ownerId: actor,
          inputMessageId,
          clientRequestId: request.clientRequestId,
          operation: request.operation,
          executionMode: operation.executionMode,
          provider: client.provider,
          model: effective.model ?? caps.model,
          status: "queued",
          request: effective,
          expiresAt: privateExpiry(),
          continuation: { submissionHash, assistantMessageId, handles: [] },
        })
        .returning();
      if (assistantMessageId)
        await tx
          .insert(messages)
          .values({ id: assistantMessageId, threadId, runId: run.id, role: "assistant", parts: [], meta: {} });
      await tx
        .update(threads)
        .set({
          updatedAt: new Date(),
        })
        .where(eq(threads.id, threadId));
      return {
        run,
        fresh: true,
        // An unnamed thread gets its title from the fast title model on its first message.
        needsTitle: firstMessage && (existingThread?.title ?? NEW_THREAD_TITLE) === NEW_THREAD_TITLE,
        attachments: referenceAttachments.map((file) => attachmentView({ ...file, messageId: inputMessageId ?? null })),
      };
    });
  }

  async function executionContext(run: StoredRun) {
    return db.transaction(async (tx) => {
      await authorizeRun(tx, run.ownerId, run.id, true);
      const definition = integration.operation(run.request);
      const history =
        run.threadId && definition.includeHistory
          ? await tx
              .select()
              .from(messages)
              .where(
                and(
                  eq(messages.threadId, run.threadId),
                  sql`${messages.id} <> ${run.inputMessageId}`,
                  sql`(${messages.runId} IS NULL OR (${messages.runId} <> ${run.id} AND EXISTS (SELECT 1 FROM assistant_runs complete WHERE complete.id = ${messages.runId} AND complete.status = 'completed' AND complete.expires_at > now())))`,
                  sql`NOT EXISTS (SELECT 1 FROM assistant_runs excluded WHERE excluded.thread_id = ${run.threadId} AND excluded.execution_mode = 'standalone' AND (excluded.id = ${messages.runId} OR excluded.input_message_id = ${messages.id}))`,
                  // Only the shown answer to each question is context; a retry never sees its earlier variants.
                  sql`NOT EXISTS (SELECT 1 FROM assistant_runs variant WHERE variant.id = ${messages.runId} AND variant.input_message_id IS NOT NULL AND (variant.input_message_id = ${run.inputMessageId} OR variant.id::text <> coalesce((SELECT chosen.meta->>'activeRunId' FROM assistant_messages chosen WHERE chosen.id = variant.input_message_id), (SELECT latest.id::text FROM assistant_runs latest WHERE latest.input_message_id = variant.input_message_id AND latest.status = 'completed' AND latest.expires_at > now() ORDER BY latest.created_at DESC LIMIT 1))))`,
                  sql`NOT EXISTS (SELECT 1 FROM assistant_runs expired WHERE expired.thread_id = ${run.threadId} AND expired.input_message_id = ${messages.id} AND expired.expires_at <= now() AND NOT EXISTS (SELECT 1 FROM assistant_runs fresh WHERE fresh.input_message_id = expired.input_message_id AND fresh.expires_at > now()))`,
                ),
              )
              .orderBy(desc(messages.updatedAt))
              .limit(24)
          : [];
      const files = run.threadId
        ? await attachmentsForRun(
            tx,
            run.ownerId,
            run.threadId,
            run.provider,
            run.request.attachmentIds ?? [],
            run.inputMessageId ?? undefined,
            run.executionMode === "standalone",
          )
        : [];
      return { history: history.reverse().map(messageView), attachments: files };
    });
  }

  function resultParts(
    response: ReturnType<typeof emptyAssistantResult>,
    calls: AIToolCall[] = [],
  ): AssistantMessagePart[] {
    return [
      ...(response.text ? [{ type: "text" as const, text: response.text }] : []),
      ...calls.flatMap((call): AssistantMessagePart[] => [
        { type: "tool-call", id: call.id, name: call.name, input: call.input },
        { type: "tool-result", id: call.id, name: call.name, output: call.output ?? { status: "pending_review" } },
      ]),
      ...response.proposals.map((proposal) => ({ type: "proposal" as const, proposal })),
    ];
  }

  function combinedUsage(...values: Array<AIResult["usage"]>): AIResult["usage"] {
    if (!values.some(Boolean)) return undefined;
    const usage: NonNullable<AIResult["usage"]> = {};
    for (const value of values)
      for (const key of ["inputTokens", "outputTokens", "totalTokens"] as const)
        if (value?.[key] !== undefined) usage[key] = (usage[key] ?? 0) + value[key];
    return usage;
  }

  async function finishRun(
    id: string,
    result: AIResult,
    proposals: AssistantProposal[],
    auxiliaryResult?: AuxiliaryResult,
    toolFailures: Array<{ toolName: string; error: Record<string, unknown> }> = [],
    activity?: AssistantActivityStep[],
  ) {
    return db.transaction(async (tx) => {
      const [candidate] = await tx.select().from(runs).where(eq(runs.id, id));
      if (!candidate) throw new AssistantError("NOT_FOUND", "Request no longer exists.", 404);
      const run = await authorizeRun(tx, candidate.ownerId, id, true);
      if (run.status === "completed") return run;
      if (!active(run))
        throw new AssistantError("CONFLICT", "This request has already stopped. Run the agent again.", 409);
      const selected = run.threadId
        ? await attachmentsForRun(
            tx,
            run.ownerId,
            run.threadId,
            run.provider,
            run.request.attachmentIds ?? [],
            run.inputMessageId ?? undefined,
            run.executionMode === "standalone",
          )
        : [];
      const validated = await integration.validateResult(
        result,
        run.request,
        proposals,
        selected.filter((file) => file.type === "artifact").map((file) => file.id),
      );
      if (validated.artifact) {
        if (!run.threadId || !integration.isArtifact(validated.artifact.value))
          throw new AssistantError("INVALID_OUTPUT", "The result is not a supported artifact.", 422);
        const attachmentId = randomUUID();
        await tx.insert(attachments).values({
          id: attachmentId,
          threadId: run.threadId,
          ownerId: run.ownerId,
          runId: run.id,
          messageId: null,
          type: "artifact",
          label: validated.artifact.label,
          data: { artifact: validated.artifact.value },
          status: "ready",
          expiresAt: run.expiresAt,
        });
        validated.response.artifact = {
          ...validated.artifact.reference,
          attachmentId,
          label: validated.artifact.label,
          agentId: validated.artifact.value.agentId,
          summary: validated.artifact.value.summary,
        };
      }
      await integration.complete?.(tx, run, validated);
      const usage = combinedUsage(result.usage, auxiliaryResult?.usage);
      const handles = [
        ...new Set(
          [...handlesOf(run), result.id, ...(auxiliaryResult?.id ? [auxiliaryResult.id] : [])].filter(Boolean),
        ),
      ];
      const now = new Date();
      const finalActivity = activity
        ? finalizeRunningActivitySteps(activity, now.getTime(), { markRunningToolsFailed: true })
        : undefined;
      const [updated] = await tx
        .update(runs)
        .set({
          status: "completed",
          model: result.model,
          providerResponseId: result.id || null,
          response: validated.response,
          usage: usage ?? null,
          continuation: {
            ...run.continuation,
            handles,
            ...(finalActivity?.length ? { activity: finalActivity } : {}),
          },
          completedAt: now,
          updatedAt: now,
          errorMessage: null,
          errorDetails: toolFailures.length ? { toolFailures } : null,
        })
        .where(eq(runs.id, id))
        .returning();
      await tx
        .update(messages)
        .set({
          parts: resultParts(validated.response, result.toolCalls),
          meta: {
            ...(usage ? { usage } : {}),
            provider: {
              name: result.provider,
              model: result.model,
              responseId: result.id,
              details: {
                ...result.details,
                metadata: result.metadata,
                ...(auxiliaryResult
                  ? {
                      auxiliary: {
                        model: auxiliaryResult.model,
                        responseId: auxiliaryResult.id,
                        usage: auxiliaryResult.usage,
                      },
                    }
                  : {}),
              },
            },
          },
          updatedAt: now,
        })
        .where(eq(messages.runId, id));
      if (run.threadId) await tx.update(threads).set({ updatedAt: now }).where(eq(threads.id, run.threadId));
      return updated;
    });
  }

  const MAX_CLIENT_ACTION_ROUNDS = 20;

  /** What a paused run saves to continue: its stage messages, the provider's loop messages and its proposals. */
  const pausedSchema = z.object({
    messages: z.array(z.custom<AIMessage>((value) => typeof value === "object" && value !== null)).min(1),
    providerMessages: z.array(z.unknown()),
    proposals: z.array(z.custom<AssistantProposal>((value) => typeof value === "object" && value !== null)),
    round: z.number().int().min(0).optional(),
  });
  const resumeSchema = z.union([
    pausedSchema.extend({
      kind: z.literal("approval").optional(),
      responses: z
        .array(z.object({ approvalId: z.string(), approved: z.boolean(), reason: z.string().optional() }))
        .min(1),
    }),
    pausedSchema.extend({
      kind: z.literal("client-action"),
      pausedRunId: z.string().min(1).optional(),
      calls: z.array(z.object({ toolCallId: z.string(), toolName: z.string(), input: z.unknown() })).optional(),
      results: z
        .array(
          z.object({
            toolCallId: z.string().min(1),
            toolName: z.string().min(1),
            output: z.unknown(),
            isError: z.boolean().optional(),
            durationMs: z.number().finite().min(0).max(300_000).optional(),
          }),
        )
        .min(1),
    }),
  ]);
  function resumeState(run: StoredRun) {
    if (run.continuation.resume === undefined) return undefined;
    const parsed = resumeSchema.safeParse(run.continuation.resume);
    if (!parsed.success)
      throw new AssistantError("CONFLICT", "This paused request can no longer continue. Run the agent again.", 409);
    return parsed.data;
  }

  /** Ends a run waiting for user approval or browser client actions; stage state goes to `continuation.paused`. */
  async function pauseRun(
    id: string,
    stage: AssistantStageRequest,
    result: AIResult,
    proposals: AssistantProposal[],
    usage: AIResult["usage"],
    kind: "approval" | "client-action",
    options: { round?: number; activity?: AssistantActivityStep[] } = {},
  ) {
    const providerMessages = kind === "approval" ? result.approval!.messages : result.clientAction!.messages;
    const pauseField =
      kind === "approval"
        ? { approval: { calls: result.approval!.requests } }
        : { clientAction: { calls: result.clientAction!.calls } };
    return db.transaction(async (tx) => {
      const [candidate] = await tx.select().from(runs).where(eq(runs.id, id));
      if (!candidate) throw new AssistantError("NOT_FOUND", "Request no longer exists.", 404);
      const run = await authorizeRun(tx, candidate.ownerId, id, true);
      if (!active(run))
        throw new AssistantError("CONFLICT", "This request has already stopped. Run the agent again.", 409);
      const response = { text: result.text, citations: [], proposals: [] };
      const handles = [...new Set([...handlesOf(run), result.id].filter(Boolean))];
      const now = new Date();
      const [updated] = await tx
        .update(runs)
        .set({
          status: kind === "approval" ? "awaiting-approval" : "awaiting-client-action",
          model: result.model,
          providerResponseId: result.id || null,
          response,
          usage: usage ?? null,
          continuation: {
            ...run.continuation,
            handles,
            ...pauseField,
            paused: {
              messages: stage.messages,
              providerMessages,
              proposals,
              ...(options.round ? { round: options.round } : {}),
            },
            ...(options.activity?.length ? { activity: options.activity } : {}),
          },
          updatedAt: now,
          errorMessage: null,
        })
        .where(eq(runs.id, id))
        .returning();
      await tx
        .update(messages)
        .set({ parts: resultParts(response, result.toolCalls), meta: usage ? { usage } : {}, updatedAt: now })
        .where(eq(messages.runId, id));
      if (run.threadId) await tx.update(threads).set({ updatedAt: now }).where(eq(threads.id, run.threadId));
      return updated;
    });
  }

  /** Creates a continuation run from a paused run and marks the paused parent completed in one transaction. */
  async function createContinuationRun(
    tx: AssistantTransaction,
    params: {
      actor: string;
      paused: StoredRun;
      clientRequestId: string;
      submissionHash: string;
      request: AssistantRunRequest;
      resume: Record<string, unknown>;
      updatedActivity: AssistantActivityStep[];
      parentPatch: (runId: string) => Record<string, unknown>;
      now: Date;
    },
  ) {
    const { actor, paused, clientRequestId, submissionHash, request, resume, updatedActivity, parentPatch, now } =
      params;
    const runId = randomUUID();
    const assistantMessageId = paused.executionMode === "standalone" ? null : randomUUID();
    const [run] = await tx
      .insert(runs)
      .values({
        id: runId,
        threadId: paused.threadId,
        resourceId: paused.resourceId,
        integrationKey: integration.key,
        ownerId: actor,
        inputMessageId: paused.inputMessageId,
        clientRequestId,
        operation: paused.operation,
        executionMode: paused.executionMode,
        provider: paused.provider,
        model: paused.model,
        status: "queued",
        request,
        expiresAt: privateExpiry(),
        continuation: {
          submissionHash,
          assistantMessageId,
          handles: [],
          ...(updatedActivity.length ? { activity: updatedActivity } : {}),
          resume,
        },
      })
      .returning();
    if (assistantMessageId)
      await tx.insert(messages).values({
        id: assistantMessageId,
        threadId: paused.threadId!,
        runId,
        role: "assistant",
        parts: [],
        meta: {},
      });
    // Like a retry, the continuation becomes the shown answer to the same question.
    if (paused.inputMessageId)
      await tx
        .update(messages)
        .set({ meta: sql`${messages.meta} - 'activeRunId'` })
        .where(eq(messages.id, paused.inputMessageId));
    const { paused: _saved, ...continuation } = paused.continuation;
    await tx
      .update(runs)
      .set({
        status: "completed",
        completedAt: now,
        updatedAt: now,
        continuation: {
          ...continuation,
          ...(updatedActivity.length ? { activity: updatedActivity } : {}),
          ...parentPatch(runId),
        },
      })
      .where(eq(runs.id, paused.id));
    return { run, fresh: true, attachments: [] };
  }

  /**
   * Records the owner's decision on a paused run once and streams the continuation run that carries it.
   * A repeated identical decision replays the existing continuation; a different one conflicts.
   */
  async function respondToApproval(actor: string, id: string, input: unknown, requestSignal: AbortSignal) {
    const decision = z
      .object({ approved: z.boolean(), reason: z.string().trim().max(1000).optional() })
      .strict()
      .parse(input);
    const reason = decision.reason || undefined;
    const started = await db.transaction(async (tx) => {
      // Locks the paused run, so concurrent responses serialise; ownership and expiry are checked here.
      const paused = await authorizeRun(tx, actor, id, true);
      const approval = approvalView(paused.continuation);
      const clientRequestId = `approval-${paused.id}`;
      if (approval?.decision) {
        if ((approval.decision === "approved") !== decision.approved)
          throw new AssistantError("CONFLICT", "This tool call already has a recorded decision.", 409);
        const [existing] = await tx
          .select({ id: runs.id })
          .from(runs)
          .where(
            and(
              eq(runs.ownerId, actor),
              eq(runs.integrationKey, integration.key),
              eq(runs.clientRequestId, clientRequestId),
            ),
          );
        if (!existing) throw new AssistantError("NOT_FOUND", "The continued request is no longer available.", 404);
        return { run: await authorizeRun(tx, actor, existing.id), fresh: false, attachments: [] };
      }
      const saved = pausedSchema.safeParse(paused.continuation.paused);
      if (paused.status !== "awaiting-approval" || !approval || !saved.success)
        throw new AssistantError("CONFLICT", "This request is not waiting for approval.", 409);
      const calls = z
        .array(z.object({ approvalId: z.string() }).passthrough())
        .parse((paused.continuation.approval as { calls: unknown }).calls);
      const now = new Date();
      const pausedActivity = parseActivitySteps(paused.continuation.activity) ?? [];
      const updatedActivity = applyApprovalDecisionToActivity(
        pausedActivity,
        approval.calls,
        decision.approved,
        reason,
        now.getTime(),
      );
      return createContinuationRun(tx, {
        actor,
        paused,
        clientRequestId,
        submissionHash: digest(decision),
        request: { ...paused.request, clientRequestId },
        resume: {
          ...saved.data,
          responses: calls.map(({ approvalId }) => ({
            approvalId,
            approved: decision.approved,
            ...(reason ? { reason } : {}),
          })),
        },
        updatedActivity,
        parentPatch: (runId) => ({
          approval: {
            ...(paused.continuation.approval as Record<string, unknown>),
            decision: { approved: decision.approved, ...(reason ? { reason } : {}), runId },
          },
        }),
        now,
      });
    });
    return executeRun(started, requestSignal);
  }

  /**
   * Records browser client-action results on a paused run once and streams the continuation run that carries them.
   * A repeated identical submission replays the existing continuation; a different one conflicts.
   */
  async function respondToClientAction(actor: string, id: string, input: unknown, requestSignal: AbortSignal) {
    const payload = z
      .object({
        results: z
          .array(
            z
              .object({
                toolCallId: z.string().min(1).max(200),
                toolName: z.string().min(1).max(120),
                output: z.unknown(),
                isError: z.boolean().optional(),
                durationMs: z.number().finite().min(0).max(300_000).optional(),
              })
              .strict(),
          )
          .min(1)
          .max(20),
        context: z.record(z.string(), z.unknown()).optional(),
      })
      .strict()
      .parse(input);
    for (const item of payload.results) {
      if (Buffer.byteLength(JSON.stringify(item.output) ?? "", "utf8") > MAX_CLIENT_ACTION_ITEM_BYTES) {
        throw new AssistantError("VALIDATION", "Client action output exceeds size limit.", 400);
      }
    }
    if (Buffer.byteLength(JSON.stringify(payload.results), "utf8") > MAX_CLIENT_ACTION_TOTAL_BYTES) {
      throw new AssistantError("VALIDATION", "Client action output exceeds size limit.", 400);
    }
    const submissionHash = digest(payload);
    const started = await db.transaction(async (tx) => {
      // Locks the paused run, so concurrent responses serialise; ownership and expiry are checked here.
      const paused = await authorizeRun(tx, actor, id, true);
      const clientAction = clientActionView(paused.continuation);
      const clientRequestId = `client-action-${paused.id}`;
      if (clientAction?.completed === true) {
        const storedAction = paused.continuation.clientAction as { submissionHash?: unknown } | undefined;
        if (typeof storedAction?.submissionHash === "string" && storedAction.submissionHash !== submissionHash)
          throw new AssistantError("CONFLICT", "This browser action already has recorded results.", 409);
        const [existing] = await tx
          .select({ id: runs.id, continuation: runs.continuation })
          .from(runs)
          .where(
            and(
              eq(runs.ownerId, actor),
              eq(runs.integrationKey, integration.key),
              eq(runs.clientRequestId, clientRequestId),
            ),
          );
        if (!existing) throw new AssistantError("NOT_FOUND", "The continued request is no longer available.", 404);
        if (existing.continuation.submissionHash !== submissionHash)
          throw new AssistantError("CONFLICT", "This browser action already has recorded results.", 409);
        return { run: await authorizeRun(tx, actor, existing.id), fresh: false, attachments: [] };
      }
      const saved = pausedSchema.safeParse(paused.continuation.paused);
      if (paused.status !== "awaiting-client-action" || !clientAction || !saved.success)
        throw new AssistantError("CONFLICT", "This request is not waiting for a browser action.", 409);
      const expected = new Map(clientAction.calls.map((call) => [call.toolCallId, call.toolName]));
      const seen = new Set<string>();
      if (
        payload.results.length !== expected.size ||
        payload.results.some((item) => {
          if (seen.has(item.toolCallId)) return true;
          seen.add(item.toolCallId);
          return expected.get(item.toolCallId) !== item.toolName;
        })
      ) {
        throw new AssistantError("VALIDATION", "The browser action results must match the pending action calls.");
      }
      const nextContext =
        payload.context !== undefined
          ? integration.validateRequest({ ...paused.request, context: payload.context }).context
          : undefined;
      const now = new Date();
      const pausedActivity = parseActivitySteps(paused.continuation.activity) ?? [];
      const updatedActivity = applyClientActionResultsToActivity(pausedActivity, payload.results, now.getTime());
      return createContinuationRun(tx, {
        actor,
        paused,
        clientRequestId,
        submissionHash,
        request: {
          ...paused.request,
          ...(nextContext !== undefined ? { context: nextContext } : {}),
          clientRequestId,
        },
        resume: {
          kind: "client-action" as const,
          ...saved.data,
          pausedRunId: paused.id,
          calls: clientAction.calls,
          results: payload.results,
        },
        updatedActivity,
        parentPatch: (runId) => ({
          clientAction: {
            ...(paused.continuation.clientAction as Record<string, unknown>),
            completed: true,
            runId,
            submissionHash,
          },
        }),
        now,
      });
    });
    return executeRun(started, requestSignal);
  }

  /** NDJSON keeps SDK/provider details behind the shared AI client. */
  async function streamRun(actor: string, input: unknown, requestSignal: AbortSignal): Promise<Response> {
    return executeRun(await startRun(actor, input), requestSignal);
  }

  /** Streams a reserved run; a duplicate (`fresh: false`) only reports its saved state. */
  function executeRun(
    started: { run: StoredRun; fresh: boolean; needsTitle?: boolean; attachments: AssistantAttachment[] },
    requestSignal: AbortSignal,
  ): Response {
    const { run, fresh, attachments: inputAttachments } = started;
    const needsTitle = started.needsTitle === true;
    // A closed tab or back navigation only stops the stream; the run keeps going and saves its result.
    // Only an explicit cancelRun aborts the provider call.
    const abort = new AbortController();
    let providerComplete = false;
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const resumeRaw = run.continuation.resume as
          { kind?: unknown; pausedRunId?: unknown; round?: unknown } | undefined;
        const isResume = resumeRaw !== undefined;
        const resumeKind = resumeRaw?.kind === "client-action" ? "client-action" : isResume ? "approval" : undefined;
        const resumeTag = resumeKind === "client-action" ? "client-action-resume" : "approval-resume";
        const traceName = formatRunTraceName({
          integrationKey: integration.key,
          operation: run.operation,
          agentName:
            run.request.agentId && integration.operationLabel(run.operation, run.request.agentId) !== run.operation
              ? integration.operationLabel(run.operation, run.request.agentId)
              : undefined,
          isResume,
          resumeKind,
        });
        await traceRun(
          {
            name: traceName,
            sessionId: run.threadId,
            userId: run.ownerId,
            tags: [integration.key, run.operation, run.provider, ...(isResume ? [resumeTag] : [])],
            metadata: {
              runId: run.id,
              integration: integration.key,
              operation: run.operation,
              provider: run.provider,
              model: run.model,
              ...(run.resourceId ? { resourceId: run.resourceId } : {}),
              ...(run.request.agentId ? { agentId: run.request.agentId } : {}),
              ...(typeof resumeRaw?.pausedRunId === "string" && resumeRaw.pausedRunId
                ? { pausedRunId: resumeRaw.pausedRunId }
                : {}),
              ...(typeof resumeRaw?.round === "number" ? { clientActionRound: String(resumeRaw.round) } : {}),
            },
            input: { message: run.request.message, settings: run.request.settings },
          },
          async (runTrace) => {
            if (runTrace.traceId) getActiveSpan()?.setAttribute("langfuse.trace_id", runTrace.traceId);
            const runStartedAt = Date.now();
            log("info", "assistant.run.started", {
              runId: run.id,
              threadId: run.threadId,
              integration: integration.key,
              operation: run.operation,
              agentId: run.request.agentId ?? null,
              provider: run.provider,
              model: run.model,
              isResume,
              fresh,
            });
            let closed = false;
            const emit = (event: AssistantEvent) => {
              if (closed || requestSignal.aborted) return;
              try {
                controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
              } catch {
                closed = true;
              }
            };
            let auxiliaryWork: Promise<AuxiliaryResult | undefined> | undefined;
            let titleWork: Promise<{ title?: string; usage?: AIResult["usage"] }> | undefined;
            const auxiliaryAbort = new AbortController();
            const cancelAuxiliary = () => auxiliaryAbort.abort();
            abort.signal.addEventListener("abort", cancelAuxiliary, { once: true });
            let completedRun: StoredRun | undefined;
            let receivedResult: AIResult | undefined;
            /** Usage of earlier completed stages of a multi-stage run. */
            let stageUsage: AIResult["usage"];
            const toolFailures: Array<{ toolName: string; error: Record<string, unknown> }> = [];
            /** Sources and search outcome of earlier stages (e.g. a researching planner). */
            let stageCitations: AIResult["citations"] = [];
            let stageSearch: AIResult["searchStatus"];
            let activity: AssistantActivityStep[] = parseActivitySteps(run.continuation.activity) ?? [];
            const toolStartTimes = new Map<string, number>();
            let stepText = "";
            try {
              emit({
                type: "run",
                run: runView(run),
                ...(inputAttachments.length ? { attachments: inputAttachments } : {}),
              });
              if (!fresh) {
                if (active(run))
                  emit({
                    type: "error",
                    message: "This request already exists. Refresh its saved status; it was not submitted again.",
                    run: runView(run),
                  });
                else emit({ type: "completed", run: runView(run) });
                return;
              }
              abort.signal.throwIfAborted();
              const operationDef = integration.operation(run.request);
              const context = await traceObservation(
                "Load conversation context",
                {
                  asType: "retriever",
                  input: {
                    threadId: run.threadId,
                    includeHistory: operationDef.includeHistory,
                    requestedAttachments: run.request.attachmentIds?.length ?? 0,
                  },
                },
                async (obs) => {
                  const loaded = await executionContext(run);
                  obs.update({
                    output: {
                      historyMessages: loaded.history.length,
                      attachments: loaded.attachments.length,
                    },
                  });
                  return loaded;
                },
              );
              abort.signal.throwIfAborted();
              await db
                .update(runs)
                .set({ status: "running", updatedAt: new Date() })
                .where(and(eq(runs.id, run.id), eq(runs.status, "queued"), sql`${runs.expiresAt} > now()`));
              // Optional enrichment must not interrupt or strand the primary execution.
              // Integrations wrap their own span only when auxiliary work actually runs.
              auxiliaryWork = integration.auxiliary
                ? Promise.resolve()
                    .then(() =>
                      integration.auxiliary!(run, auxiliaryAbort.signal, (tx) => authorizeRun(tx, run.ownerId, run.id)),
                    )
                    .catch(() => undefined)
                : undefined;
              // The title runs beside the reply on the fast model; it never fails or delays the run beyond its cap.
              titleWork =
                needsTitle && run.threadId
                  ? traceObservation(
                      "Generate thread title",
                      {
                        asType: "span",
                        input: {
                          threadId: run.threadId,
                          messagePreview: run.request.message.slice(0, 120),
                        },
                      },
                      async (obs) => {
                        const titled = await threadTitle(
                          run,
                          run.threadId!,
                          AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]),
                        );
                        obs.update({ output: { title: titled.title ?? null } });
                        return titled;
                      },
                    )
                  : undefined;
              const resume = resumeState(run);
              if (resume?.kind === "client-action") {
                const inputByCallId = new Map((resume.calls ?? []).map((call) => [call.toolCallId, call.input]));
                for (const item of resume.results) {
                  const statusMessage = item.isError
                    ? item.output &&
                      typeof item.output === "object" &&
                      "error" in item.output &&
                      typeof (item.output as { error?: unknown }).error === "string"
                      ? (item.output as { error: string }).error
                      : typeof item.output === "string"
                        ? item.output
                        : "Browser action failed."
                    : undefined;
                  try {
                    recordToolExecution({
                      toolName: item.toolName,
                      toolCallId: item.toolCallId,
                      input: inputByCallId.get(item.toolCallId),
                      output: item.output,
                      isError: item.isError,
                      statusMessage,
                      durationMs: item.durationMs,
                      label: { kind: "tool", rawName: item.toolName },
                      metadata: {
                        execution: "browser",
                        toolKind: "client-action",
                        ...(resume.pausedRunId ? { pausedRunId: resume.pausedRunId } : {}),
                        ...(resume.round !== undefined ? { round: resume.round } : {}),
                      },
                    });
                  } catch (cause) {
                    logError("assistant.client_action.trace_failed", cause, {
                      runId: run.id,
                      toolName: item.toolName,
                      toolCallId: item.toolCallId,
                    });
                  }
                  log(item.isError ? "warn" : "info", "assistant.client_action.completed", {
                    runId: run.id,
                    pausedRunId: resume.pausedRunId ?? null,
                    integration: integration.key,
                    toolName: item.toolName,
                    toolCallId: item.toolCallId,
                    isError: Boolean(item.isError),
                    durationMs: item.durationMs ?? null,
                    round: resume.round ?? null,
                  });
                }
              }
              // A continuation keeps the proposals its paused run already made.
              const proposals: AssistantProposal[] = [...(resume?.proposals ?? [])];
              let providerRequest: AssistantStageRequest | undefined = await traceObservation(
                "Build agent request",
                {
                  asType: "span",
                  input: {
                    integration: integration.key,
                    operation: run.operation,
                    ...(run.request.agentId ? { agentId: run.request.agentId } : {}),
                    historyMessages: context.history.length,
                    attachments: context.attachments.length,
                  },
                },
                async (obs) => {
                  const built = await integration.buildRequest({
                    run,
                    ...context,
                    proposals,
                    signal: abort.signal,
                    reportToolFailure: (toolName, error) => {
                      toolFailures.push({ toolName, error: errorDetails(error) });
                      recordTraceEvent(`Tool failed · ${humanizeName(toolName)}`, {
                        level: "WARNING",
                        statusMessage: errorMessage(error, "Tool failed"),
                        metadata: { toolName },
                      });
                      logError("assistant.tool_failed", error, {
                        runId: run.id,
                        integration: integration.key,
                        toolName,
                      });
                    },
                  });
                  const toolNames = Object.keys(built.tools ?? {});
                  obs.update({
                    output: {
                      stage: built.stage ?? null,
                      toolCount: toolNames.length,
                      tools: toolNames,
                      webSearch: Boolean(built.webSearch),
                      structuredOutput: Boolean(built.schema),
                    },
                  });
                  return built;
                },
              );
              // The tools come from a fresh build; the conversation is the one saved at the pause.
              if (resume && providerRequest) {
                if (resume.kind === "client-action") {
                  // Refresh leading system messages from the fresh build so screen navigation/context updates reach the model.
                  const systemMessages = providerRequest.messages.filter((message) => message.role === "system");
                  const nonSystemMessages = resume.messages.filter((message) => message.role !== "system");
                  providerRequest = {
                    ...providerRequest,
                    messages: [...systemMessages, ...nonSystemMessages],
                    resume: { kind: "client-action", messages: resume.providerMessages, results: resume.results },
                  };
                } else {
                  providerRequest = {
                    ...providerRequest,
                    messages: resume.messages,
                    resume: { messages: resume.providerMessages, responses: resume.responses },
                  };
                }
              }
              const client = await createAIClient(run.provider);
              /** A user cancel flips the stored status; later stages check it before starting. */
              const stopIfCancelled = async () => {
                const [current] = await db.select({ status: runs.status }).from(runs).where(eq(runs.id, run.id));
                if (!current || !ACTIVE_RUN_STATUSES.some((status) => status === current.status)) abort.abort();
                abort.signal.throwIfAborted();
              };
              // Multi-stage integrations chain agents; each stage's result builds the next, the last one finishes the run.
              for (let index = 0; providerRequest; index++) {
                const stage: AssistantStageRequest = providerRequest;
                providerRequest = undefined;
                stepText = "";
                if (index > 0) await stopIfCancelled();
                stage.metadata = { ...stage.metadata, feature: integration.key, runId: run.id };
                stage.model ??= run.model;
                stage.signal ??= abort.signal;
                const levels = effortLevels(run.provider, stage.model);
                const wanted = run.request.effort ?? integration.agentEffort?.(run.request.agentId) ?? "medium";
                // A level the model lacks (Max on Haiku) falls back to its highest one.
                if (levels.length) stage.effort ??= levels.includes(wanted) ? wanted : levels.at(-1);
                const stageLabel =
                  stage.stage ||
                  stage.trace?.label ||
                  (index === 0 && !stage.next ? humanizeName(run.operation) : `Stage ${index + 1}`);
                stage.trace = { ...stage.trace, label: stage.trace?.label ?? stageLabel };
                if (stage.stage && (index > 0 || stage.next || stage.finalize)) {
                  const stepEvent: AssistantEvent = { type: "step", index, label: stage.stage };
                  activity = applyAssistantEventToActivity(activity, stepEvent);
                  emit(stepEvent);
                }
                const stageStartedAt = Date.now();
                const stageToolNames = Object.keys(stage.tools ?? {});
                await traceObservation(
                  stageLabel,
                  {
                    asType: "agent",
                    input: {
                      message: run.request.message,
                      model: stage.model,
                      effort: stage.effort,
                      webSearch: Boolean(stage.webSearch),
                      ...(stageToolNames.length ? { tools: stageToolNames } : {}),
                    },
                    metadata: {
                      stageIndex: index,
                      model: stage.model,
                      effort: stage.effort,
                      webSearch: Boolean(stage.webSearch),
                      ...(stage.trace?.metadata ?? {}),
                    },
                  },
                  async (stageObs) => {
                    for await (const event of client.stream(stage)) {
                      if (event.type === "text-delta") {
                        if (!stage.schema) stepText += event.text;
                        activity = applyAssistantEventToActivity(activity, { type: "text-delta", text: event.text });
                        if (!stage.schema && !stage.next) emit(event);
                      } else if (event.type === "reasoning-delta") {
                        activity = applyAssistantEventToActivity(activity, {
                          type: "reasoning-delta",
                          text: event.text,
                        });
                        emit(event);
                      } else if (event.type === "tool-call") {
                        if (stepText.trim()) {
                          activity = appendNoteStep(activity, stepText);
                          stepText = "";
                        }
                        const source: "server" | "client" =
                          stage.tools?.[event.call.name] && !stage.tools[event.call.name].execute
                            ? "client"
                            : event.call.name.startsWith("ui_")
                              ? "client"
                              : "server";
                        toolStartTimes.set(event.call.id, Date.now());
                        const wireEvent: AssistantEvent = {
                          type: "tool-call",
                          id: event.call.id,
                          name: event.call.name,
                          input: sanitizeActivityValue(event.call.input),
                          source,
                        };
                        activity = applyAssistantEventToActivity(activity, wireEvent);
                        emit(wireEvent);
                      } else if (event.type === "tool-result") {
                        const startedAt = toolStartTimes.get(event.call.id);
                        const durationMs = startedAt !== undefined ? Math.max(0, Date.now() - startedAt) : undefined;
                        if (startedAt !== undefined) toolStartTimes.delete(event.call.id);
                        const sanitizedOutput = sanitizeActivityValue(event.call.output);
                        const isError =
                          event.call.output instanceof Error || isErrorToolOutput(sanitizedOutput) ? true : undefined;
                        const wireEvent: AssistantEvent = {
                          type: "tool-result",
                          id: event.call.id,
                          name: event.call.name,
                          output: sanitizedOutput,
                          ...(isError ? { isError } : {}),
                          ...(durationMs !== undefined ? { durationMs } : {}),
                        };
                        activity = applyAssistantEventToActivity(activity, wireEvent);
                        emit(wireEvent);
                      } else if (event.type === "citation") {
                        const wireEvent: AssistantEvent = {
                          type: "citation",
                          citation: { url: event.citation.url, title: event.citation.title },
                        };
                        activity = applyAssistantEventToActivity(activity, wireEvent);
                        emit(wireEvent);
                      } else if (event.type === "output") {
                        const text = stage.next ? undefined : integration.partialText?.(event.output, run.request);
                        if (text !== undefined) emit({ type: "text", text });
                      } else if (event.type === "response") {
                        await db
                          .update(runs)
                          .set({
                            providerResponseId: event.response.id || null,
                            model: event.response.model,
                            updatedAt: new Date(),
                            continuation: sql`${runs.continuation} || ${JSON.stringify({ handles: [event.response.id].filter(Boolean) })}::jsonb`,
                          })
                          .where(eq(runs.id, run.id));
                      } else if (event.type === "completed") {
                        abort.signal.throwIfAborted();
                        receivedResult = event.result;
                        log("info", "assistant.run.stage_completed", {
                          runId: run.id,
                          integration: integration.key,
                          stage: stageLabel,
                          stageIndex: index,
                          model: event.result.model,
                          status: event.result.status,
                          durationMs: Date.now() - stageStartedAt,
                          toolCalls: event.result.toolCalls.length,
                          inputTokens: event.result.usage?.inputTokens,
                          outputTokens: event.result.usage?.outputTokens,
                        });
                        stageObs.update({
                          output: event.result.output != null ? event.result.output : event.result.text,
                          metadata: {
                            status: event.result.status,
                            toolCallCount: event.result.toolCalls.length,
                            citationCount: event.result.citations.length,
                          },
                        });
                        if (event.result.approval) {
                          // Only the top-level agent of an interactive section can wait for a person.
                          if (index > 0 || stage.next || !integration.approvals?.(run.request))
                            throw new AssistantError(
                              "APPROVAL_UNSUPPORTED",
                              "A tool here needs approval, but only the main agent of an assistant conversation can ask for it. Ask an admin to turn off approval for that tool or attach it to the main agent.",
                            );
                          providerComplete = true;
                          auxiliaryAbort.abort();
                          const [auxiliaryResult, titled] = await Promise.all([auxiliaryWork, titleWork]);
                          if (titled?.title) emit({ type: "title", title: titled.title });
                          recordTraceEvent("Pause for user approval", {
                            metadata: {
                              approvalCount: event.result.approval.requests.length,
                              tools: event.result.approval.requests.map((req) => req.toolName),
                            },
                          });
                          if (stepText.trim()) {
                            activity = appendNoteStep(activity, stepText);
                            stepText = "";
                          }
                          activity = applyApprovalPauseToActivity(activity, event.result.approval.requests);
                          const paused = await pauseRun(
                            run.id,
                            stage,
                            event.result,
                            proposals,
                            combinedUsage(stageUsage, event.result.usage, auxiliaryResult?.usage, titled?.usage),
                            "approval",
                            { round: resume?.round, activity },
                          );
                          runTrace.update({ metadata: { status: "awaiting-approval" } });
                          log("info", "assistant.run.paused_for_approval", {
                            runId: run.id,
                            integration: integration.key,
                            durationMs: Date.now() - runStartedAt,
                            approvalCount: event.result.approval.requests.length,
                            tools: event.result.approval.requests.map((req) => req.toolName),
                          });
                          emit({ type: "completed", run: runView(paused) });
                          continue;
                        }
                        if (event.result.clientAction) {
                          if (index > 0 || stage.next || !integration.clientActions?.(run.request))
                            throw new AssistantError(
                              "CLIENT_ACTION_UNSUPPORTED",
                              "A browser action was requested, but this assistant cannot run screen actions here.",
                            );
                          const currentRound = resume?.round ?? 0;
                          if (currentRound >= MAX_CLIENT_ACTION_ROUNDS)
                            throw new AssistantError(
                              "CLIENT_ACTION_LIMIT",
                              "Reached the maximum number of consecutive screen actions for one turn.",
                            );
                          providerComplete = true;
                          auxiliaryAbort.abort();
                          const [auxiliaryResult, titled] = await Promise.all([auxiliaryWork, titleWork]);
                          if (titled?.title) emit({ type: "title", title: titled.title });
                          recordTraceEvent("Pause for client action", {
                            metadata: {
                              actionCount: event.result.clientAction.calls.length,
                              tools: event.result.clientAction.calls.map((call) => call.toolName),
                              round: currentRound + 1,
                            },
                          });
                          if (stepText.trim()) {
                            activity = appendNoteStep(activity, stepText);
                            stepText = "";
                          }
                          activity = applyClientActionPauseToActivity(activity, event.result.clientAction.calls);
                          activity = finalizeRunningActivitySteps(activity, Date.now(), {
                            keepClientToolsRunning: true,
                          });
                          const paused = await pauseRun(
                            run.id,
                            stage,
                            event.result,
                            proposals,
                            combinedUsage(stageUsage, event.result.usage, auxiliaryResult?.usage, titled?.usage),
                            "client-action",
                            { round: currentRound + 1, activity },
                          );
                          runTrace.update({ metadata: { status: "awaiting-client-action" } });
                          log("info", "assistant.run.paused_for_client_action", {
                            runId: run.id,
                            integration: integration.key,
                            durationMs: Date.now() - runStartedAt,
                            actionCount: event.result.clientAction.calls.length,
                            tools: event.result.clientAction.calls.map((call) => call.toolName),
                            round: currentRound + 1,
                          });
                          emit({ type: "completed", run: runView(paused) });
                          continue;
                        }
                        if (event.result.status !== "completed") {
                          const error = new AIError(
                            event.result.status === "cancelled" ? "CANCELLED" : "INVALID_OUTPUT",
                            event.result.error?.message ?? "The assistant did not finish its response. Try again.",
                          );
                          error.usage = event.result.usage;
                          throw error;
                        }
                        providerRequest = stage.next?.(event.result);
                        if (providerRequest) {
                          stageUsage = combinedUsage(stageUsage, event.result.usage);
                          stageCitations = [...stageCitations, ...event.result.citations];
                          if (event.result.searchStatus && event.result.searchStatus !== "not_requested")
                            stageSearch = event.result.searchStatus;
                          receivedResult = undefined;
                          continue;
                        }
                        let finalResult = event.result;
                        if (stage.finalize) {
                          await stopIfCancelled();
                          const stepEvent: AssistantEvent = {
                            type: "step",
                            index: index + 1,
                            label: stage.finalize.stage,
                          };
                          activity = applyAssistantEventToActivity(activity, stepEvent);
                          emit(stepEvent);
                          await db.update(runs).set({ updatedAt: new Date() }).where(eq(runs.id, run.id));
                          finalResult = await traceObservation(
                            stage.finalize.stage || "Finalize result",
                            {
                              asType: "chain",
                              input: {
                                stage: stage.finalize.stage || "Finalize result",
                                textLength: event.result.text.length,
                              },
                            },
                            async (obs) => {
                              const finalized = await stage.finalize!.run(event.result, abort.signal);
                              obs.update({
                                output: {
                                  status: finalized.status,
                                  textLength: finalized.text.length,
                                },
                              });
                              return finalized;
                            },
                          );
                          abort.signal.throwIfAborted();
                        }
                        providerComplete = true;
                        await db
                          .update(runs)
                          .set({ continuation: sql`${runs.continuation} || '{"resultReceived":true}'::jsonb` })
                          .where(eq(runs.id, run.id));
                        auxiliaryAbort.abort();
                        const [auxiliaryResult, titled] = await Promise.all([auxiliaryWork, titleWork]);
                        if (titled?.title) emit({ type: "title", title: titled.title });
                        completedRun = await traceObservation(
                          "Validate & save result",
                          {
                            asType: "span",
                            input: {
                              runId: run.id,
                              model: finalResult.model,
                              textLength: finalResult.text.length,
                              toolCalls: finalResult.toolCalls.length,
                              proposals: proposals.length,
                              toolFailures: toolFailures.length,
                            },
                          },
                          async (obs) => {
                            const saved = await finishRun(
                              run.id,
                              {
                                ...finalResult,
                                usage: combinedUsage(stageUsage, finalResult.usage),
                                citations: [...stageCitations, ...finalResult.citations],
                                searchStatus:
                                  finalResult.searchStatus && finalResult.searchStatus !== "not_requested"
                                    ? finalResult.searchStatus
                                    : (stageSearch ?? finalResult.searchStatus),
                              },
                              proposals,
                              {
                                ...auxiliaryResult,
                                usage: combinedUsage(auxiliaryResult?.usage, titled?.usage),
                              },
                              toolFailures,
                              activity,
                            );
                            obs.update({
                              output: {
                                status: saved.status,
                                proposalCount: saved.response?.proposals.length ?? 0,
                                hasArtifact: Boolean(saved.response?.artifact),
                                citationCount: saved.response?.citations.length ?? 0,
                              },
                            });
                            return saved;
                          },
                        );
                        runTrace.update({
                          output: completedRun.response,
                          metadata: {
                            status: "completed",
                            toolFailureCount: toolFailures.length,
                            proposalCount: completedRun.response?.proposals.length ?? 0,
                          },
                          ...(toolFailures.length ? { level: "WARNING" } : {}),
                        });
                        const totalUsage = combinedUsage(
                          stageUsage,
                          finalResult.usage,
                          auxiliaryResult?.usage,
                          titled?.usage,
                        );
                        log("info", "assistant.run.completed", {
                          runId: run.id,
                          integration: integration.key,
                          operation: run.operation,
                          provider: run.provider,
                          model: completedRun.model,
                          durationMs: Date.now() - runStartedAt,
                          inputTokens: totalUsage?.inputTokens,
                          outputTokens: totalUsage?.outputTokens,
                          proposals: completedRun.response?.proposals.length ?? 0,
                          toolFailures: toolFailures.length,
                        });
                        for (const proposal of completedRun.response?.proposals ?? [])
                          emit({ type: "proposal", proposal });
                        emit({ type: "completed", run: runView(completedRun) });
                      }
                    }
                  },
                );
              }
              if (!providerComplete) throw new Error("The provider stream ended without a final result.");
            } catch (error) {
              auxiliaryAbort.abort();
              const [auxiliaryResult, titled] = await Promise.all([auxiliaryWork, titleWork?.catch(() => undefined)]);
              if (titled?.title) emit({ type: "title", title: titled.title });
              const cancelled =
                (abort.signal.aborted && !providerComplete) || (error instanceof AIError && error.code === "CANCELLED");
              const failure = {
                runId: run.id,
                integration: integration.key,
                operation: run.operation,
                provider: run.provider,
                model: receivedResult?.model ?? run.model,
                providerResponseId: receivedResult?.id,
                ...(runTrace.traceId ? { traceId: runTrace.traceId } : {}),
              };
              if (cancelled) log("info", "assistant.run_cancelled", failure);
              else
                logError("assistant.run_failed", error, {
                  ...failure,
                  aiCode: error instanceof AIError ? error.code : undefined,
                });
              const message =
                abort.signal.aborted && !providerComplete
                  ? "Request cancelled."
                  : error instanceof AssistantError || error instanceof AIError
                    ? error.message
                    : "Generation was interrupted. Your input is saved; try again when ready.";
              runTrace.update({
                level: cancelled ? "WARNING" : "ERROR",
                statusMessage: message,
                metadata: { status: cancelled ? "cancelled" : "failed", toolFailureCount: toolFailures.length },
              });
              const usage = combinedUsage(
                stageUsage,
                receivedResult?.usage ?? (error instanceof AIError ? error.usage : undefined),
                auxiliaryResult?.usage,
                titled?.usage,
              );
              // A failed save must never swallow the error event: the client would only see a dropped stream.
              const finalizedActivity = finalizeRunningActivitySteps(activity, Date.now(), {
                markRunningToolsFailed: true,
              });
              let failed: typeof runs.$inferSelect | undefined;
              try {
                [failed] = await db
                  .update(runs)
                  .set({
                    status: cancelled ? "cancelled" : "failed",
                    ...(usage ? { usage } : {}),
                    ...(finalizedActivity.length
                      ? {
                          continuation: sql`${runs.continuation} || ${JSON.stringify({ activity: finalizedActivity })}::jsonb`,
                        }
                      : {}),
                    errorMessage: message,
                    ...(cancelled
                      ? {}
                      : {
                          errorDetails: {
                            ...failure,
                            aiCode: error instanceof AIError ? error.code : undefined,
                            error: errorDetails(error),
                            toolErrors: receivedResult?.details?.toolErrors,
                            toolFailures: toolFailures.length ? toolFailures : undefined,
                          },
                        }),
                    completedAt: new Date(),
                    updatedAt: new Date(),
                  })
                  .where(
                    and(
                      eq(runs.id, run.id),
                      sql`${runs.status} IN ('queued','running','unknown')`,
                      sql`${runs.expiresAt} > now()`,
                      sql`coalesce(${runs.continuation}->>'cleared','false') <> 'true'`,
                    ),
                  )
                  .returning();
                if (failed)
                  await db
                    .update(messages)
                    .set({
                      meta: {
                        ...(usage ? { usage } : {}),
                        provider: {
                          name: run.provider,
                          model: receivedResult?.model ?? failed.model,
                          details: auxiliaryResult
                            ? {
                                auxiliary: {
                                  model: auxiliaryResult.model,
                                  responseId: auxiliaryResult.id,
                                  usage: auxiliaryResult.usage,
                                },
                              }
                            : {},
                        },
                      },
                      updatedAt: new Date(),
                    })
                    .where(eq(messages.runId, run.id));
              } catch (saveError) {
                logError("assistant.run_failure_save_failed", saveError, failure);
              }
              emit({ type: "error", message, ...(failed ? { run: runView(failed) } : {}) });
            } finally {
              abort.signal.removeEventListener("abort", cancelAuxiliary);
              try {
                controller.close();
              } catch {
                /* The browser may have disconnected. */
              }
              if (completedRun) await cleanupCompletedResponses(completedRun);
              // Releases per-run resources (e.g. agent MCP clients) on every exit path, including failures.
              abort.abort();
            }
          },
        );
        await flushLangfuse();
      },
    });
    return new Response(body, {
      headers: {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "private, no-store",
        "X-Accel-Buffering": "no",
      },
    });
  }

  /** Names the thread with the fast title model; leaves it unnamed on failure and never overwrites a rename. */
  async function threadTitle(run: StoredRun, threadId: string, signal: AbortSignal) {
    let result: AIResult | undefined;
    try {
      const client = await createAIClient(run.provider, "title");
      result = await client.generate({
        model: client.model,
        signal,
        messages: [
          {
            role: "system",
            content:
              "Write a short title, at most six words, for a conversation that starts with the user's message. Return only the title, without quotes or a final full stop.",
          },
          { role: "user", content: run.request.message.slice(0, 2000) },
        ],
        metadata: { feature: `${integration.key}-thread-title`, runId: run.id },
        trace: { label: "Generate thread title" },
      });
      const title = result.text
        .trim()
        .replace(/^["'“]+|["'”.]+$/g, "")
        .replace(/\s+/g, " ")
        .slice(0, 80);
      if (!title || signal.aborted || result.status !== "completed") return { usage: result.usage };
      const [saved] = await db
        .update(threads)
        .set({ title })
        .where(and(eq(threads.id, threadId), eq(threads.title, NEW_THREAD_TITLE)))
        .returning({ id: threads.id });
      return { title: saved ? title : undefined, usage: result.usage };
    } catch (error) {
      return { usage: result?.usage ?? (error instanceof AIError ? error.usage : undefined) };
    }
  }

  async function cleanupCompletedResponses(run: StoredRun) {
    try {
      const client = await createAIClient(run.provider);
      for (const id of handlesOf(run)) await client.deleteResponse(id);
      await db
        .update(runs)
        .set({ continuation: sql`${runs.continuation} || '{"providerDeleted":true}'::jsonb` })
        .where(eq(runs.id, run.id));
    } catch {
      /* Keep handles for resource cleanup retry. */
    }
  }
  async function getRun(actor: string, id: string) {
    return runView(await db.transaction((tx) => authorizeRun(tx, actor, id)));
  }
  /** Explicit stop from the owner. The running stream sees the status and stops before its next agent or save. */
  async function cancelRun(actor: string, id: string) {
    return db.transaction(async (tx) => {
      const run = await authorizeRun(tx, actor, id, true);
      if (!active(run) && run.status !== "awaiting-client-action") return runView(run);
      const now = new Date();
      const existingActivity = parseActivitySteps(run.continuation.activity);
      const finalizedActivity = existingActivity
        ? finalizeRunningActivitySteps(existingActivity, now.getTime(), { markRunningToolsFailed: true })
        : undefined;
      const { paused: _paused, ...restContinuation } = run.continuation;
      const [cancelled] = await tx
        .update(runs)
        .set({
          status: "cancelled",
          errorMessage: "Request cancelled.",
          ...(finalizedActivity?.length || run.status === "awaiting-client-action"
            ? {
                continuation: {
                  ...restContinuation,
                  ...(finalizedActivity?.length ? { activity: finalizedActivity } : {}),
                },
              }
            : {}),
          completedAt: now,
          updatedAt: now,
        })
        .where(and(eq(runs.id, id), sql`${runs.status} IN ('queued','running','unknown','awaiting-client-action')`))
        .returning();
      if (cancelled && run.inputMessageId) {
        await tx
          .update(messages)
          .set({ meta: sql`${messages.meta} - 'activeRunId'` })
          .where(and(eq(messages.id, run.inputMessageId), sql`${messages.meta}->>'activeRunId' = ${id}`));
      }
      return runView(cancelled ?? run);
    });
  }
  async function updateProposal(actor: string, id: string, proposalId: string, input: unknown) {
    const { status } = z
      .object({ status: z.enum(["applied", "discarded", "stale", "failed"]) })
      .strict()
      .parse(input);
    if (!proposalId || proposalId.length > 200) throw new AssistantError("VALIDATION", "Invalid proposal identity.");
    return db.transaction(async (tx) => {
      const run = await authorizeRun(tx, actor, id, true);
      if (run.status !== "completed" || !run.response)
        throw new AssistantError("CONFLICT", "Wait for the complete suggestion before applying it.", 409);
      const proposal = run.response.proposals.find((item) => item.id === proposalId);
      if (!proposal) throw new AssistantError("NOT_FOUND", "Proposal not found.", 404);
      if (proposal.status !== "pending" && proposal.status !== status)
        throw new AssistantError("CONFLICT", "This proposal already has a recorded outcome.", 409);
      const response = {
        ...run.response,
        proposals: run.response.proposals.map((item) => (item.id === proposalId ? { ...item, status } : item)),
      };
      const now = new Date();
      const [updated] = await tx.update(runs).set({ response, updatedAt: now }).where(eq(runs.id, id)).returning();
      const [message] = await tx.select().from(messages).where(eq(messages.runId, id));
      if (message)
        await tx
          .update(messages)
          .set({
            parts: parseMessageParts(message.parts).map((part) =>
              part.type === "proposal" && part.proposal.id === proposalId
                ? { ...part, proposal: { ...part.proposal, status } }
                : part,
            ),
            updatedAt: now,
          })
          .where(eq(messages.id, message.id));
      return runView(updated);
    });
  }

  return {
    startRun,
    streamRun,
    respondToApproval,
    respondToClientAction,
    getRun,
    cancelRun,
    updateProposal,
    authorizeRun,
  };
}

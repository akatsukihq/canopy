"use client";

/**
 * Spawns the one tool worker and drives a single job through it.
 *
 * The `new URL("./tool.worker.ts", import.meta.url)` below must stay written
 * out literally — that inline form is the only shape a bundler recognises as a
 * worker entry. Nothing worker-only may be imported here.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { CANCEL_WATCHDOG_MS, getRuntimeLimits } from "./limits";
import { cleanupArtifactJobWithRetry } from "./artifacts";
import type { ToolPagePreview } from "./run";
import type { ToolSpec } from "./spec";
import {
  beginWorkerJob,
  cancelWorkerJob,
  createToolInspectionCloseRequest,
  createToolInspectRequest,
  createToolJobState,
  createToolTextRequest,
  createToolWorkerRequest,
  createToolThumbnailRequest,
  isToolWorkerResponse,
  reduceWorkerJobState,
  type ToolInspectRequestInput,
  type ToolJobState,
  type ToolPageText,
  type ToolRunRequestInput,
  type ToolWorkerMessage,
} from "./workerProtocol";

export type ToolRunHandle = {
  readonly state: ToolJobState;
  /** Page geometry from the last completed inspection; empty until then. */
  readonly previews: readonly ToolPagePreview[];
  /** Starts a job, replacing any job already running. Returns its id. */
  readonly start: (request: ToolRunRequestInput) => string;
  /** Starts a page inspection, replacing any job already running. */
  readonly inspect: (request: ToolInspectRequestInput) => string;
  /** Requests raster bytes for pages in or near the page-picker viewport. */
  readonly requestThumbnails: (pageNumbers: readonly number[], renderWidth?: number) => void;
  /** Extracts viewport-normalised text bounding boxes from the open inspection session. */
  readonly requestText: (pageNumbers?: readonly number[]) => Promise<readonly ToolPageText[]>;
  /** Closes the open inspection document while retaining its page geometry. */
  readonly closeInspection: () => void;
  readonly cancel: () => void;
  /** Releases one completed result, or every retained result when omitted. */
  readonly cleanupArtifacts: (jobId?: string) => void;
  readonly reset: () => void;
};

const MAX_IN_FLIGHT_PREVIEWS = 4;
const MAX_PREVIEW_BATCH = 3;
const MAX_THUMBNAIL_BATCH = 6;

type PendingThumbnailEntry = {
  readonly pageNumber: number;
  readonly renderWidth: number | undefined;
};

/** Picks the highest-priority (most recently requested) compatible batch to dispatch next. */
export function selectNextThumbnailBatch(
  pending: Map<number, number | undefined>,
  maxCount: number,
): { readonly pageNumbers: number[]; readonly renderWidth: number | undefined } | null {
  if (pending.size === 0 || maxCount < 1) return null;
  const entries = Array.from(pending.entries()) as readonly (readonly [number, number | undefined])[];
  const newest = entries[entries.length - 1];
  const targetWidth = newest[1];
  const batchLimit = Math.min(maxCount, targetWidth === undefined ? MAX_THUMBNAIL_BATCH : MAX_PREVIEW_BATCH);
  const selected: PendingThumbnailEntry[] = [];
  for (let index = entries.length - 1; index >= 0 && selected.length < batchLimit; index -= 1) {
    const [pageNumber, width] = entries[index];
    if (width === targetWidth) {
      selected.push({ pageNumber, renderWidth: width });
    }
  }
  for (const entry of selected) pending.delete(entry.pageNumber);
  // Keep ascending page order within the small batch so adjacent pages render top-to-bottom.
  selected.sort((left, right) => left.pageNumber - right.pageNumber);
  return {
    pageNumbers: selected.map((entry) => entry.pageNumber),
    renderWidth: targetWidth,
  };
}

/** `spec` is attached to every run and inspection; the worker has no other copy. */
export function useToolRun(spec?: ToolSpec): ToolRunHandle {
  const [state, setState] = useState<ToolJobState>(createToolJobState);
  const stateRef = useRef(state);
  const workerRef = useRef<Worker | null>(null);
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The runtime owns when a displayed result is replaced. Keep every delivered
  // result alive until it releases it, or this host resets/unmounts.
  const completedArtifactJobs = useRef(new Set<string>());
  const inspectionRef = useRef<{
    readonly jobId: string;
    readonly inFlight: Map<number, number | undefined>;
    readonly pending: Map<number, number | undefined>;
    flushScheduled: boolean;
  } | null>(null);
  const pendingTextRef = useRef<
    Array<{
      readonly resolve: (pages: readonly ToolPageText[]) => void;
      readonly reject: (reason: Error) => void;
    }>
  >([]);

  const rejectPendingText = useCallback(() => {
    const pending = pendingTextRef.current.splice(0);
    if (pending.length === 0) return;
    const error = new Error("PDF inspection ended before text extraction completed.");
    for (const entry of pending) entry.reject(error);
  }, []);

  const apply = useCallback((next: ToolJobState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const terminate = useCallback(() => {
    rejectPendingText();
    if (watchdogRef.current !== null) {
      clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
    workerRef.current?.terminate();
    workerRef.current = null;
    inspectionRef.current = null;
  }, [rejectPendingText]);

  const cleanupJob = useCallback((jobId: string | null) => {
    if (!jobId) return;
    completedArtifactJobs.current.delete(jobId);
    void cleanupArtifactJobWithRetry(jobId).catch(() => undefined);
  }, []);

  const abortWorker = useCallback((jobId: string | null) => {
    if (jobId && workerRef.current) {
      workerRef.current.postMessage({ type: "cancel", jobId });
    }
  }, []);

  const cleanupCurrentArtifacts = useCallback(
    (completedJobId?: string) => {
      if (completedJobId !== undefined) {
        if (completedArtifactJobs.current.has(completedJobId)) cleanupJob(completedJobId);
        return;
      }
      for (const jobId of completedArtifactJobs.current) cleanupJob(jobId);
      const { jobId, status } = stateRef.current;
      if (status === "completed") cleanupJob(jobId);
    },
    [cleanupJob],
  );

  useEffect(
    () => () => {
      rejectPendingText();
      const jobId = stateRef.current.jobId;
      const currentWorker = workerRef.current;
      if (jobId && currentWorker && inspectionRef.current?.jobId === jobId) {
        currentWorker.postMessage(createToolInspectionCloseRequest(jobId));
        window.setTimeout(() => currentWorker.terminate(), CANCEL_WATCHDOG_MS);
        workerRef.current = null;
        inspectionRef.current = null;
      } else {
        abortWorker(jobId);
        terminate();
      }
      cleanupJob(jobId);
      for (const completedJobId of completedArtifactJobs.current) cleanupJob(completedJobId);
    },
    [abortWorker, cleanupJob, rejectPendingText, terminate],
  );

  const drainThumbnails = useCallback(() => {
    const session = inspectionRef.current;
    const worker = workerRef.current;
    const current = stateRef.current;
    if (!session || !worker || current.jobId !== session.jobId || current.status !== "completed") {
      return;
    }
    const cacheLimit = getRuntimeLimits().pdfThumbnailCacheSize;
    const maxInFlight = Math.min(MAX_IN_FLIGHT_PREVIEWS, cacheLimit);
    const available = maxInFlight - session.inFlight.size;
    if (available < 1 || session.pending.size === 0) return;

    const previewByPage = new Map(current.previews.map((preview) => [preview.pageNumber, preview] as const));
    for (const [pageNumber, wantedWidth] of session.pending) {
      const preview = previewByPage.get(pageNumber);
      if (!preview) {
        session.pending.delete(pageNumber);
        continue;
      }
      const buffer = (preview as { readonly buffer?: unknown }).buffer;
      const renderedWidth = (preview as { readonly renderWidth?: number }).renderWidth ?? 0;
      if (buffer instanceof ArrayBuffer && (wantedWidth === undefined || renderedWidth >= wantedWidth)) {
        session.pending.delete(pageNumber);
      }
    }

    const batch = selectNextThumbnailBatch(session.pending, available);
    if (!batch || batch.pageNumbers.length === 0) return;
    for (const pageNumber of batch.pageNumbers) {
      session.inFlight.set(pageNumber, batch.renderWidth);
    }
    worker.postMessage(
      createToolThumbnailRequest({
        jobId: session.jobId,
        pageNumbers: batch.pageNumbers,
        renderWidth: batch.renderWidth,
      }),
    );
  }, []);

  /** One job at a time: every dispatch replaces the worker and the job state. */
  const dispatch = useCallback(
    (message: ToolWorkerMessage): string => {
      const previousJobId = stateRef.current.jobId;
      const previousInspection = inspectionRef.current;
      const inspectionWorker = workerRef.current;
      if (message.type === "inspect" && previousInspection && inspectionWorker) {
        rejectPendingText();
        cleanupJob(previousJobId);
        apply(beginWorkerJob(stateRef.current, message.jobId));
        inspectionRef.current = {
          jobId: message.jobId,
          inFlight: new Map(),
          pending: new Map(),
          flushScheduled: false,
        };
        // `inspectJob` closes the previous range-backed document before opening
        // this one, so a selection change does not rely on abrupt termination.
        inspectionWorker.postMessage(message);
        return message.jobId;
      }
      abortWorker(previousJobId);
      terminate();
      if (!previousJobId || !completedArtifactJobs.current.has(previousJobId)) cleanupJob(previousJobId);
      const worker = new Worker(new URL("./tool.worker.ts", import.meta.url), {
        name: "canopy-tool-worker",
      });
      workerRef.current = worker;
      worker.onmessage = (event: MessageEvent<unknown>) => {
        if (!isToolWorkerResponse(event.data)) return;
        if (workerRef.current !== worker || stateRef.current.jobId !== event.data.jobId) {
          if (event.data.type === "success" && !completedArtifactJobs.current.has(event.data.jobId))
            cleanupJob(event.data.jobId);
          return;
        }
        if (event.data.type === "inspection-closed") {
          terminate();
          return;
        }
        if (event.data.type === "thumbnails") {
          const session = inspectionRef.current;
          if (!session || session.jobId !== event.data.jobId) return;
          for (const preview of event.data.previews) {
            session.inFlight.delete(preview.pageNumber);
          }
          apply(reduceWorkerJobState(stateRef.current, event.data));
          drainThumbnails();
          return;
        }
        if (event.data.type === "inspect-text-result") {
          const session = inspectionRef.current;
          if (!session || session.jobId !== event.data.jobId) return;
          const pending = pendingTextRef.current.splice(0);
          for (const entry of pending) entry.resolve(event.data.pages);
          return;
        }
        const next = reduceWorkerJobState(stateRef.current, event.data);
        if (event.data.type === "success") {
          if (next.status === "completed") completedArtifactJobs.current.add(event.data.jobId);
          else cleanupJob(event.data.jobId);
        } else if (event.data.type === "failure" || event.data.type === "canceled") {
          rejectPendingText();
          cleanupJob(event.data.jobId);
        }
        if (event.data.type === "inspected" && next.status === "completed") {
          inspectionRef.current = {
            jobId: event.data.jobId,
            inFlight: new Map(),
            pending: new Map(),
            flushScheduled: false,
          };
        } else if (next.status !== "running") {
          terminate();
        }
        apply(next);
      };
      worker.onerror = (event: ErrorEvent) => {
        if (workerRef.current !== worker) return;
        const jobId = stateRef.current.jobId;
        if (!jobId) return;
        rejectPendingText();
        cleanupJob(jobId);
        terminate();
        apply(
          reduceWorkerJobState(stateRef.current, {
            type: "failure",
            jobId,
            code: "worker-crashed",
            message: event.message || "The browser worker failed to start.",
            recovery: "Reload the page and try again.",
          }),
        );
      };
      apply(beginWorkerJob(stateRef.current, message.jobId));
      if (message.type === "inspect") {
        inspectionRef.current = {
          jobId: message.jobId,
          inFlight: new Map(),
          pending: new Map(),
          flushScheduled: false,
        };
      }
      worker.postMessage(message);
      return message.jobId;
    },
    [abortWorker, apply, cleanupJob, drainThumbnails, rejectPendingText, terminate],
  );

  const start = useCallback(
    (request: ToolRunRequestInput): string => {
      const message = createToolWorkerRequest({
        ...request,
        spec: request.spec ?? spec,
        limits: getRuntimeLimits(),
        jobId: crypto.randomUUID(),
      });
      return dispatch(message);
    },
    [dispatch, spec],
  );

  const inspect = useCallback(
    (request: ToolInspectRequestInput): string =>
      dispatch(
        createToolInspectRequest({
          ...request,
          spec: request.spec ?? spec,
          limits: getRuntimeLimits(),
          jobId: crypto.randomUUID(),
        }),
      ),
    [dispatch, spec],
  );

  const requestThumbnails = useCallback(
    (pageNumbers: readonly number[], renderWidth?: number) => {
      const session = inspectionRef.current;
      const worker = workerRef.current;
      const current = stateRef.current;
      if (!session || !worker || current.jobId !== session.jobId || current.status !== "completed") {
        return;
      }
      const previewByPage = new Map(current.previews.map((preview) => [preview.pageNumber, preview] as const));
      const cacheLimit = getRuntimeLimits().pdfThumbnailCacheSize;
      let queued = false;
      for (const pageNumber of new Set(pageNumbers)) {
        const preview = previewByPage.get(pageNumber);
        if (!preview) continue;
        const buffer = (preview as { readonly buffer?: unknown }).buffer;
        const renderedWidth = (preview as { readonly renderWidth?: number }).renderWidth ?? 0;
        if (buffer instanceof ArrayBuffer && (renderWidth === undefined || renderedWidth >= renderWidth)) {
          continue;
        }
        if (session.inFlight.has(pageNumber)) {
          const inFlightWidth = session.inFlight.get(pageNumber);
          if (renderWidth === undefined || (inFlightWidth !== undefined && inFlightWidth >= renderWidth)) {
            continue;
          }
        }
        const existingPendingWidth = session.pending.get(pageNumber);
        const mergedWidth =
          renderWidth === undefined
            ? existingPendingWidth
            : existingPendingWidth === undefined
              ? renderWidth
              : Math.max(existingPendingWidth, renderWidth);
        // Move to back of Map so recently scrolled-to pages render first (LIFO).
        session.pending.delete(pageNumber);
        session.pending.set(pageNumber, mergedWidth);
        queued = true;
      }
      while (session.pending.size > cacheLimit) {
        const oldest = session.pending.keys().next().value as number | undefined;
        if (oldest === undefined) break;
        session.pending.delete(oldest);
      }
      if (!queued || session.flushScheduled) return;
      session.flushScheduled = true;
      queueMicrotask(() => {
        if (inspectionRef.current !== session) return;
        session.flushScheduled = false;
        drainThumbnails();
      });
    },
    [drainThumbnails],
  );

  const requestText = useCallback((pageNumbers?: readonly number[]): Promise<readonly ToolPageText[]> => {
    const session = inspectionRef.current;
    const worker = workerRef.current;
    const current = stateRef.current;
    if (!session || !worker || current.jobId !== session.jobId || current.status !== "completed") {
      return Promise.reject(new Error("PDF inspection ended before text extraction completed."));
    }
    let message: ToolWorkerMessage;
    try {
      message = createToolTextRequest({ jobId: session.jobId, pageNumbers });
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error("Invalid PDF text request."));
    }
    return new Promise<readonly ToolPageText[]>((resolve, reject) => {
      pendingTextRef.current.push({ resolve, reject });
      worker.postMessage(message);
    });
  }, []);

  const closeInspection = useCallback(() => {
    rejectPendingText();
    const session = inspectionRef.current;
    const worker = workerRef.current;
    if (!session || !worker) return;
    inspectionRef.current = null;
    worker.postMessage(createToolInspectionCloseRequest(session.jobId));
    watchdogRef.current = setTimeout(() => {
      if (workerRef.current === worker) terminate();
    }, CANCEL_WATCHDOG_MS);
  }, [rejectPendingText, terminate]);

  const cancel = useCallback(() => {
    const canceled = cancelWorkerJob(stateRef.current);
    if (!canceled) return;
    workerRef.current?.postMessage(canceled.message);
    apply(canceled.state);
    watchdogRef.current = setTimeout(() => {
      terminate();
      cleanupJob(canceled.message.jobId);
    }, CANCEL_WATCHDOG_MS);
  }, [apply, cleanupJob, terminate]);

  const reset = useCallback(() => {
    const jobId = stateRef.current.jobId;
    const session = inspectionRef.current;
    if (session && workerRef.current) {
      closeInspection();
    } else {
      abortWorker(jobId);
      terminate();
    }
    cleanupJob(jobId);
    for (const completedJobId of completedArtifactJobs.current) cleanupJob(completedJobId);
    apply(createToolJobState());
  }, [abortWorker, apply, cleanupJob, closeInspection, terminate]);

  return {
    state,
    previews: state.previews,
    start,
    inspect,
    requestThumbnails,
    requestText,
    closeInspection,
    cancel,
    cleanupArtifacts: cleanupCurrentArtifacts,
    reset,
  };
}

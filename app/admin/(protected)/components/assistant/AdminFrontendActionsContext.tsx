"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { boundScreenSnapshots, type ScreenFieldSpec, type ScreenFormSnapshot } from "@/lib/admin/frontendActions";
import type { AssistantClientActionCall, AssistantClientActionResult } from "@/lib/assistant/types";
import { appHref, internalSubdomainPath } from "@/lib/routing/subdomains";

const NAVIGATE_POLL_MS = 100;
const NAVIGATE_TIMEOUT_MS = 10_000;
const NAVIGATE_SETTLE_MS = 100;
const REDIRECT_STABLE_TICKS = 3;

type ScreenFormState = {
  canEdit: boolean;
  dirty: boolean;
  activeTab?: string;
  form: Record<string, unknown>;
  options?: Record<string, unknown>;
  errors?: Record<string, string>;
  meta?: Record<string, unknown>;
  supportsDiscard?: boolean;
};

type ScreenFormConfig = {
  id: string;
  description: string;
  fields: Record<string, ScreenFieldSpec>;
  getState: () => ScreenFormState;
  setFields: (fields: Record<string, unknown>, activeTab?: string) => unknown | Promise<unknown>;
  unsetFields?: (fields?: string[], discardAll?: boolean) => unknown | Promise<unknown>;
  enabled?: boolean;
};

type RegisteredScreenForm = {
  id: string;
  getDescription: () => string;
  getFields: () => Record<string, ScreenFieldSpec>;
  getState: () => ScreenFormState;
  setFields: (fields: Record<string, unknown>, activeTab?: string) => unknown | Promise<unknown>;
  unsetFields?: (fields?: string[], discardAll?: boolean) => unknown | Promise<unknown>;
  supportsUnset?: () => boolean;
};

type AdminFrontendActionsHandle = {
  executeCalls: (
    calls: readonly AssistantClientActionCall[],
    signal?: AbortSignal,
  ) => Promise<AssistantClientActionResult[]>;
  getCurrentLocation: () => { pathname: string; search: string };
};

export type EditableFieldParserContext<TForm> = {
  form: TForm;
  patch: Partial<TForm>;
  rejected: string[];
};

export type EditableFieldParseResult<TForm> = { ok: true; value?: unknown; patch?: Partial<TForm> } | { ok: false };

export type EditableScreenFormConfig<TForm extends object> = {
  screenId: string;
  title?: string;
  description: string;
  fields: Record<string, ScreenFieldSpec>;
  canEdit: boolean;
  busy?: boolean;
  enabled?: boolean;
  form: TForm;
  saved: TForm;
  setForm: Dispatch<SetStateAction<TForm>>;
  errors?: Record<string, string>;
  onMutate?: (changedKeys: readonly string[], mode: "set" | "unset" | "discard") => void;
  serializeForm?: (form: TForm) => Record<string, unknown>;
  getMeta?: (form: TForm) => Record<string, unknown>;
  getOptions?: () => Record<string, unknown>;
  getDirty?: (form: TForm) => boolean;
  getErrors?: (form: TForm) => Record<string, string>;
  activeTab?: {
    current: string;
    allowed: readonly string[];
    set: (tab: string) => void;
  };
  rejectedFields?: Record<string, string>;
  fieldParsers?: Record<
    string,
    (raw: unknown, ctx: EditableFieldParserContext<TForm>) => EditableFieldParseResult<TForm>
  >;
  unsetField?: (current: TForm, saved: TForm, key: string) => Partial<TForm> | undefined;
  applyPatch?: (current: TForm, patch: Partial<TForm>, changedKeys: string[], mode: "set" | "unset") => TForm;
  preserveOnDiscard?: (current: TForm, saved: TForm) => TForm;
  validate?: (nextForm: TForm) => Record<string, string> | string[] | undefined;
  note?: (nextForm: TForm, changedKeys: string[]) => string | undefined;
};

type AdminFrontendActionsContextValue = {
  registerForm: (entry: RegisteredScreenForm) => () => void;
  publicApi: AdminFrontendActionsHandle;
};

function normalizeAdminPathname(pathname: string): string {
  const stripped = (pathname || "/").split(/[?#]/, 1)[0] || "/";
  const internal = internalSubdomainPath("admin", stripped).replace(/\/+$/, "");
  return internal || "/admin";
}

function normalizeSearch(search: string): string {
  const trimmed = search.trim();
  if (!trimmed || trimmed === "?") return "";
  const raw = trimmed.startsWith("?") ? trimmed.slice(1) : trimmed;
  const params = new URLSearchParams(raw);
  const entries = [...params.entries()].sort(([aKey, aVal], [bKey, bVal]) =>
    aKey === bKey ? aVal.localeCompare(bVal) : aKey.localeCompare(bKey),
  );
  if (entries.length === 0) return "";
  return `?${new URLSearchParams(entries).toString()}`;
}

function parseTargetUrl(targetUrl: string): { path: string; search: string } {
  const withoutHash = (targetUrl || "/").split("#", 1)[0] ?? "/";
  const queryIndex = withoutHash.indexOf("?");
  const rawPath = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const rawSearch = queryIndex >= 0 ? withoutHash.slice(queryIndex) : "";
  return {
    path: normalizeAdminPathname(rawPath),
    search: normalizeSearch(rawSearch),
  };
}

function isValidAdminPath(rawPath: string): boolean {
  const pathOnly = rawPath.split(/[?#]/, 1)[0] ?? "";
  if (
    rawPath.length === 0 ||
    rawPath.length > 300 ||
    rawPath.startsWith("//") ||
    rawPath.includes("\\") ||
    rawPath.includes("://") ||
    /[\u0000-\u001f\u007f]/.test(rawPath) ||
    !(pathOnly === "/admin" || pathOnly.startsWith("/admin/"))
  ) {
    return false;
  }
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathOnly);
  } catch {
    return false;
  }
  return (
    !decodedPath.includes("\\") &&
    !/[\u0000-\u001f\u007f]/.test(decodedPath) &&
    !/(^|\/)\.\.(\/|$)/.test(pathOnly) &&
    !/(^|\/)\.\.(\/|$)/.test(decodedPath)
  );
}

function toToolResult(result: unknown): { output: unknown; isError: boolean } {
  const failed =
    result !== null && typeof result === "object" && "ok" in result && (result as { ok?: unknown }).ok === false;
  return {
    output: result === undefined ? { ok: true } : result,
    isError: Boolean(failed),
  };
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const FALLBACK_PUBLIC_API: AdminFrontendActionsHandle = {
  executeCalls: async (calls) =>
    calls.map((call) => ({
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      output: { ok: false, error: "Screen controller is not mounted." },
      isError: true,
      durationMs: 0,
    })),
  getCurrentLocation: () => ({ pathname: "/admin", search: "" }),
};

const AdminFrontendActionsContext = createContext<AdminFrontendActionsContextValue | null>(null);

export function AdminFrontendActionsProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const rawPathname = usePathname() ?? "/admin";
  const normalizedPathname = normalizeAdminPathname(rawPathname);

  const pathnameRef = useRef(normalizedPathname);
  useEffect(() => {
    pathnameRef.current = normalizedPathname;
  }, [normalizedPathname]);

  const formsRef = useRef(new Map<string, RegisteredScreenForm>());

  const registerForm = useCallback((entry: RegisteredScreenForm) => {
    formsRef.current.set(entry.id, entry);
    return () => {
      if (formsRef.current.get(entry.id) === entry) {
        formsRef.current.delete(entry.id);
      }
    };
  }, []);

  const getCurrentLocation = useCallback(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    return { pathname: pathnameRef.current, search };
  }, []);

  const readSnapshots = useCallback((): ScreenFormSnapshot[] => {
    const snapshots: ScreenFormSnapshot[] = [];
    for (const entry of formsRef.current.values()) {
      try {
        const state = entry.getState();
        snapshots.push({
          id: entry.id,
          description: entry.getDescription().trim() || entry.id,
          canEdit: state.canEdit,
          dirty: state.dirty,
          ...(state.activeTab ? { activeTab: state.activeTab } : {}),
          form: state.form,
          fields: entry.getFields(),
          ...(state.options ? { options: state.options } : {}),
          ...(state.errors && Object.keys(state.errors).length > 0 ? { errors: state.errors } : {}),
          ...(state.meta ? { meta: state.meta } : {}),
          ...(state.supportsDiscard !== undefined ? { supportsDiscard: state.supportsDiscard } : {}),
        });
      } catch {
        // Ignore a failing screen snapshot getter rather than failing the whole read.
      }
    }
    return boundScreenSnapshots(snapshots);
  }, []);

  const resolveForm = useCallback(
    (screenId?: string): { ok: true; entry: RegisteredScreenForm } | { ok: false; error: string } => {
      if (screenId) {
        const exact = formsRef.current.get(screenId);
        if (exact) return { ok: true, entry: exact };
        const mounted = [...formsRef.current.keys()];
        return {
          ok: false,
          error:
            mounted.length > 0
              ? `Screen '${screenId}' is not mounted. Mounted screens: ${mounted.join(", ")}.`
              : "No editable form is currently mounted on this page. Navigate to an editor screen first.",
        };
      }
      const entries = [...formsRef.current.values()];
      if (entries.length === 0) {
        return {
          ok: false,
          error: "No editable form is currently mounted on this page. Navigate to an editor screen first.",
        };
      }
      if (entries.length === 1) return { ok: true, entry: entries[0] };
      return {
        ok: false,
        error: `Multiple forms are mounted (${entries.map((e) => e.id).join(", ")}). Pass screenId from ui_getScreenState.`,
      };
    },
    [],
  );

  const resolveEditableForm = useCallback(
    (rawScreenId: unknown): { ok: true; entry: RegisteredScreenForm } | { ok: false; error: string } => {
      const screenId = typeof rawScreenId === "string" && rawScreenId.trim() ? rawScreenId.trim() : undefined;
      const resolved = resolveForm(screenId);
      if (!resolved.ok) return resolved;
      if (!resolved.entry.getState().canEdit) {
        return {
          ok: false,
          error: "This screen is read-only for the current administrator (canEdit is false).",
        };
      }
      return resolved;
    },
    [resolveForm],
  );

  const runTool = useCallback(
    async (
      toolName: string,
      input: Record<string, unknown>,
      signal?: AbortSignal,
    ): Promise<{ output: unknown; isError: boolean }> => {
      if (toolName === "ui_navigate") {
        const rawPath = typeof input.path === "string" ? input.path.trim() : "";
        if (!isValidAdminPath(rawPath)) {
          return {
            output: {
              ok: false,
              error: "Invalid path. Only internal /admin paths starting with '/admin' are allowed.",
            },
            isError: true,
          };
        }
        const target = parseTargetUrl(rawPath);
        const currentNormalizedSearch = () =>
          typeof window !== "undefined" ? normalizeSearch(window.location.search) : "";
        const isAtTarget = () => pathnameRef.current === target.path && currentNormalizedSearch() === target.search;

        if (isAtTarget()) {
          const loc = getCurrentLocation();
          return {
            output: {
              ok: true,
              alreadyOnPage: true,
              navigatedTo: rawPath,
              currentPath: loc.pathname,
              ...(loc.search ? { currentSearch: loc.search } : {}),
              mountedScreens: [...formsRef.current.keys()],
            },
            isError: false,
          };
        }

        const startPath = pathnameRef.current;
        const startSearch = currentNormalizedSearch();
        router.push(appHref(rawPath));
        const deadline = Date.now() + NAVIGATE_TIMEOUT_MS;
        let reached = false;
        let redirected = false;
        let redirectedLocation: { path: string; search: string } | null = null;
        let redirectedTicks = 0;

        while (Date.now() < deadline) {
          const waited = await abortableDelay(NAVIGATE_POLL_MS, signal);
          if (!waited || signal?.aborted) {
            return { output: { ok: false, error: "Navigation was cancelled." }, isError: true };
          }
          if (isAtTarget()) {
            reached = true;
            // Give mounted page effects one short tick to register their useScreenForm controller.
            const settled = await abortableDelay(NAVIGATE_SETTLE_MS, signal);
            if (!settled || signal?.aborted) {
              return { output: { ok: false, error: "Navigation was cancelled." }, isError: true };
            }
            break;
          }

          const curPath = pathnameRef.current;
          const curSearch = currentNormalizedSearch();
          const movedFromStart = curPath !== startPath || curSearch !== startSearch;
          const isAdminLocation = curPath === "/admin" || curPath.startsWith("/admin/");
          if (movedFromStart && isAdminLocation) {
            if (redirectedLocation && redirectedLocation.path === curPath && redirectedLocation.search === curSearch) {
              redirectedTicks += 1;
            } else {
              redirectedLocation = { path: curPath, search: curSearch };
              redirectedTicks = 1;
            }
            if (redirectedTicks >= REDIRECT_STABLE_TICKS) {
              redirected = true;
              const settled = await abortableDelay(NAVIGATE_SETTLE_MS, signal);
              if (!settled || signal?.aborted) {
                return { output: { ok: false, error: "Navigation was cancelled." }, isError: true };
              }
              break;
            }
          } else {
            redirectedLocation = null;
            redirectedTicks = 0;
          }
        }

        const loc = getCurrentLocation();
        const succeeded = reached || redirected;
        const didRedirect = redirected && !isAtTarget();
        return {
          output: {
            ok: succeeded,
            ...(didRedirect ? { redirected: true } : {}),
            navigatedTo: rawPath,
            currentPath: loc.pathname,
            ...(loc.search ? { currentSearch: loc.search } : {}),
            mountedScreens: [...formsRef.current.keys()],
            ...(!succeeded
              ? {
                  error:
                    "Navigation timed out before the target page finished loading. Call ui_getScreenState or ask the admin to retry.",
                }
              : {}),
          },
          isError: !succeeded,
        };
      }

      if (toolName === "ui_getScreenState") {
        const loc = getCurrentLocation();
        const screens = readSnapshots();
        return {
          output: {
            ok: true,
            currentPath: loc.pathname,
            ...(loc.search ? { currentSearch: loc.search } : {}),
            screens,
          },
          isError: false,
        };
      }

      if (toolName === "ui_setFields") {
        const rawJson = typeof input.fieldsJson === "string" ? input.fieldsJson.trim() : "";
        if (!rawJson) {
          return {
            output: { ok: false, error: "fieldsJson is required and must be a JSON object string." },
            isError: true,
          };
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawJson);
        } catch (cause) {
          return {
            output: {
              ok: false,
              error: `fieldsJson is not valid JSON: ${cause instanceof Error ? cause.message : "parse error"}`,
            },
            isError: true,
          };
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { output: { ok: false, error: "fieldsJson must decode to a JSON object." }, isError: true };
        }

        const resolved = resolveEditableForm(input.screenId);
        if (!resolved.ok) return { output: { ok: false, error: resolved.error }, isError: true };

        const activeTab =
          typeof input.activeTab === "string" && input.activeTab.trim() ? input.activeTab.trim() : undefined;
        return toToolResult(await resolved.entry.setFields(parsed as Record<string, unknown>, activeTab));
      }

      if (toolName === "ui_unsetFields") {
        const resolved = resolveEditableForm(input.screenId);
        if (!resolved.ok) return { output: { ok: false, error: resolved.error }, isError: true };

        const fields = Array.isArray(input.fields)
          ? input.fields
              .filter((f): f is string => typeof f === "string")
              .map((f) => f.trim())
              .filter(Boolean)
          : undefined;
        const discardAll = input.discardAll === true;

        if (!discardAll && (!fields || fields.length === 0)) {
          return {
            output: { ok: false, error: "Provide at least one field name in 'fields' or set discardAll: true." },
            isError: true,
          };
        }
        if (!resolved.entry.unsetFields || (resolved.entry.supportsUnset && !resolved.entry.supportsUnset())) {
          return {
            output: {
              ok: false,
              error: `Screen '${resolved.entry.id}' does not support unsetting or discarding fields.`,
            },
            isError: true,
          };
        }

        return toToolResult(await resolved.entry.unsetFields(fields, discardAll));
      }

      return {
        output: { ok: false, error: `Unknown browser action '${toolName}'.` },
        isError: true,
      };
    },
    [getCurrentLocation, readSnapshots, resolveEditableForm, router],
  );

  const executeCalls = useCallback(
    async (
      calls: readonly AssistantClientActionCall[],
      signal?: AbortSignal,
    ): Promise<AssistantClientActionResult[]> => {
      const now = () =>
        typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
      const results: AssistantClientActionResult[] = [];
      for (let index = 0; index < calls.length; index++) {
        const call = calls[index];
        if (signal?.aborted) {
          results.push({
            toolCallId: call.toolCallId,
            toolName: call.toolName,
            output: { ok: false, error: "Action cancelled." },
            isError: true,
            durationMs: 0,
          });
          continue;
        }
        const startedAt = now();
        let failed = false;
        try {
          const input =
            call.input && typeof call.input === "object" && !Array.isArray(call.input)
              ? (call.input as Record<string, unknown>)
              : {};
          const { output, isError } = await runTool(call.toolName, input, signal);
          failed = isError;
          const endedAt = now();
          results.push({
            toolCallId: call.toolCallId,
            toolName: call.toolName,
            output,
            isError,
            durationMs: Math.max(0, Math.round(endedAt - startedAt)),
          });
        } catch (cause) {
          failed = true;
          const endedAt = now();
          results.push({
            toolCallId: call.toolCallId,
            toolName: call.toolName,
            output: {
              ok: false,
              error: cause instanceof Error ? cause.message : "Failed to execute screen action.",
            },
            isError: true,
            durationMs: Math.max(0, Math.round(endedAt - startedAt)),
          });
        }

        if (
          !failed &&
          (call.toolName === "ui_setFields" || call.toolName === "ui_unsetFields") &&
          index < calls.length - 1
        ) {
          // Yield one tick so React commits state and effects before subsequent calls inspect or mutate the screen.
          await abortableDelay(0, signal);
        }
      }
      return results;
    },
    [runTool],
  );

  const contextValue = useMemo<AdminFrontendActionsContextValue>(
    () => ({
      registerForm,
      publicApi: {
        executeCalls,
        getCurrentLocation,
      },
    }),
    [registerForm, executeCalls, getCurrentLocation],
  );

  return <AdminFrontendActionsContext.Provider value={contextValue}>{children}</AdminFrontendActionsContext.Provider>;
}

/**
 * Registers an admin page's live editable form with the Admin Assistant so `ui_getScreenState`,
 * `ui_setFields`, and `ui_unsetFields` can inspect and draft non-secret changes on demand.
 */
export function useScreenForm(config: ScreenFormConfig): void {
  const context = useContext(AdminFrontendActionsContext);
  const enabled = config.enabled !== false;
  const configRef = useRef(config);

  useEffect(() => {
    configRef.current = config;
  });

  useEffect(() => {
    if (!context || !enabled || !config.id.trim()) return;
    return context.registerForm({
      id: config.id,
      getDescription: () => configRef.current.description,
      getFields: () => configRef.current.fields,
      getState: () => configRef.current.getState(),
      setFields: (fields, activeTab) => configRef.current.setFields(fields, activeTab),
      unsetFields: (fields, discardAll) => configRef.current.unsetFields?.(fields, discardAll),
      supportsUnset: () => Boolean(configRef.current.unsetFields),
    });
  }, [context, config.id, enabled]);
}

function validateSpecValue(key: string, raw: unknown, spec: ScreenFieldSpec, rejected: string[]): boolean {
  switch (spec.type) {
    case "string":
      if (typeof raw !== "string") {
        rejected.push(`${key}: expected a string.`);
        return false;
      }
      if (spec.enum && !spec.enum.includes(raw)) {
        rejected.push(`${key}: must be one of ${spec.enum.join(", ")}.`);
        return false;
      }
      return true;
    case "boolean":
      if (typeof raw !== "boolean") {
        rejected.push(`${key}: expected a boolean.`);
        return false;
      }
      return true;
    case "number":
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        rejected.push(`${key}: expected a finite number.`);
        return false;
      }
      return true;
    case "array":
      if (!Array.isArray(raw)) {
        rejected.push(`${key}: expected an array.`);
        return false;
      }
      return true;
    case "object":
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        rejected.push(`${key}: expected an object.`);
        return false;
      }
      return true;
  }
}

/**
 * Spec-driven screen form controller for admin editors.
 * Handles unknown-key rejection, schema-driven field validation, active tab switching,
 * latest-state ref synchronization for batched tool calls, secret-safe discardAll, and unsetFields.
 */
export function useEditableScreenForm<TForm extends object>(config: EditableScreenFormConfig<TForm>): void {
  const formRef = useRef(config.form);
  useEffect(() => {
    formRef.current = config.form;
  }, [config.form]);

  const tabRef = useRef(config.activeTab?.current);
  useEffect(() => {
    tabRef.current = config.activeTab?.current;
  }, [config.activeTab?.current]);

  const formLabel = config.title ? `${config.title} form` : "Form";

  useScreenForm({
    id: config.screenId,
    description: config.description,
    fields: config.fields,
    enabled: config.enabled,
    getState: () => {
      const current = formRef.current;
      const dirty = config.getDirty
        ? config.getDirty(current)
        : JSON.stringify(current) !== JSON.stringify(config.saved);
      const serialized = config.serializeForm
        ? config.serializeForm(current)
        : ({ ...current } as Record<string, unknown>);
      const stateErrors = config.getErrors ? config.getErrors(current) : config.errors;
      return {
        canEdit: config.canEdit,
        dirty,
        ...(config.activeTab ? { activeTab: tabRef.current ?? config.activeTab.current } : {}),
        supportsDiscard: true,
        form: serialized,
        ...(config.getOptions ? { options: config.getOptions() } : {}),
        ...(stateErrors && Object.keys(stateErrors).length > 0 ? { errors: stateErrors } : {}),
        ...(config.getMeta ? { meta: config.getMeta(current) } : {}),
      };
    },
    setFields: (input, activeTabArg) => {
      if (!config.canEdit || config.busy) {
        return { ok: false, error: `${formLabel} is not editable right now.` };
      }

      const current = formRef.current;
      const patch: Partial<TForm> = {};
      const updatedFields: string[] = [];
      const rejected: string[] = [];
      let nextTab: string | null = null;

      for (const key of Object.keys(input)) {
        if (key === "activeTab" && config.activeTab) continue;
        if (config.rejectedFields && Object.hasOwn(config.rejectedFields, key)) {
          rejected.push(`${key}: ${config.rejectedFields[key]}`);
        } else if (!Object.hasOwn(config.fields, key)) {
          rejected.push(`${key}: unknown, read-only, or secret field.`);
        }
      }

      for (const [key, spec] of Object.entries(config.fields)) {
        const raw = input[key];
        if (raw === undefined) continue;
        if (config.rejectedFields && Object.hasOwn(config.rejectedFields, key)) continue;

        const parser = config.fieldParsers?.[key];
        if (parser) {
          const parsed = parser(raw, { form: current, patch, rejected });
          if (parsed.ok) {
            if (parsed.patch) {
              Object.assign(patch, parsed.patch);
            } else {
              (patch as Record<string, unknown>)[key] = parsed.value;
            }
            updatedFields.push(key);
          }
          continue;
        }

        if (validateSpecValue(key, raw, spec, rejected)) {
          (patch as Record<string, unknown>)[key] = raw;
          updatedFields.push(key);
        }
      }

      const requestedTab = activeTabArg ?? (config.activeTab ? input.activeTab : undefined);
      if (requestedTab !== undefined) {
        if (!config.activeTab) {
          rejected.push("activeTab: this screen does not support switching tabs.");
        } else if (typeof requestedTab === "string" && config.activeTab.allowed.includes(requestedTab)) {
          nextTab = requestedTab;
          updatedFields.push("activeTab");
        } else {
          rejected.push(`activeTab: '${String(requestedTab)}' is not available in this editor.`);
        }
      }

      if (updatedFields.length === 0) {
        return {
          ok: false,
          error: `No valid editable ${config.title ? `${config.title.toLowerCase()} ` : ""}fields were provided to update.`,
          ...(rejected.length ? { rejected } : {}),
        };
      }

      const hasFormPatch = Object.keys(patch).length > 0;
      const baseUpdatedFields = [...updatedFields];
      const nextForm: TForm = hasFormPatch
        ? config.applyPatch
          ? config.applyPatch(current, patch, updatedFields, "set")
          : { ...current, ...patch }
        : current;

      if (hasFormPatch) {
        formRef.current = nextForm;
        config.setForm((prev) =>
          config.applyPatch ? config.applyPatch(prev, patch, [...baseUpdatedFields], "set") : { ...prev, ...patch },
        );
        config.onMutate?.(updatedFields, "set");
      }

      if (nextTab && config.activeTab) {
        tabRef.current = nextTab;
        config.activeTab.set(nextTab);
      }

      const validation = config.validate?.(nextForm);
      const hasValidation = Array.isArray(validation)
        ? validation.length > 0
        : validation !== undefined && Object.keys(validation).length > 0;
      const resolvedNote =
        config.note?.(nextForm, updatedFields) ??
        `${formLabel} updated on screen. Ask the admin to review and click Save.`;

      return {
        ok: true,
        updatedFields,
        ...(rejected.length ? { rejected } : {}),
        ...(hasValidation ? { validationErrors: validation } : {}),
        ...(resolvedNote ? { note: resolvedNote } : {}),
      };
    },
    unsetFields: (requestedFields, discardAll) => {
      if (!config.canEdit || config.busy) {
        return { ok: false, error: `${formLabel} is not editable right now.` };
      }
      if (discardAll === true) {
        const current = formRef.current;
        const nextForm = config.preserveOnDiscard ? config.preserveOnDiscard(current, config.saved) : config.saved;
        formRef.current = nextForm;
        config.setForm((prev) =>
          config.preserveOnDiscard ? config.preserveOnDiscard(prev, config.saved) : config.saved,
        );
        config.onMutate?.([], "discard");
        return { ok: true, discarded: true };
      }

      const current = formRef.current;
      const patch: Partial<TForm> = {};
      const unset: string[] = [];
      const rejected: string[] = [];

      for (const field of new Set(requestedFields ?? [])) {
        if (config.rejectedFields && Object.hasOwn(config.rejectedFields, field)) {
          rejected.push(`${field}: ${config.rejectedFields[field]}`);
          continue;
        }
        if (!Object.hasOwn(config.fields, field)) {
          rejected.push(`${field}: unknown, read-only, or secret field.`);
          continue;
        }
        const customPatch = config.unsetField?.(current, config.saved, field);
        if (customPatch) {
          Object.assign(patch, customPatch);
        } else {
          (patch as Record<string, unknown>)[field] = (config.saved as Record<string, unknown>)[field];
        }
        unset.push(field);
      }

      if (unset.length === 0) {
        return {
          ok: false,
          error: `No valid editable ${config.title ? `${config.title.toLowerCase()} ` : ""}fields were provided to unset.`,
          ...(rejected.length ? { rejected } : {}),
        };
      }

      const baseUnset = [...unset];
      const nextForm: TForm = config.applyPatch
        ? config.applyPatch(current, patch, unset, "unset")
        : { ...current, ...patch };
      formRef.current = nextForm;
      config.setForm((prev) =>
        config.applyPatch ? config.applyPatch(prev, patch, [...baseUnset], "unset") : { ...prev, ...patch },
      );
      config.onMutate?.(unset, "unset");

      return {
        ok: true,
        unsetFields: unset,
        ...(rejected.length ? { rejected } : {}),
      };
    },
  });
}

export function useAdminFrontendActions(): AdminFrontendActionsHandle {
  const context = useContext(AdminFrontendActionsContext);
  return context ? context.publicApi : FALLBACK_PUBLIC_API;
}

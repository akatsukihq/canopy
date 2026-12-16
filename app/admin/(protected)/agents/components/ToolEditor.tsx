"use client";

import { useEditableScreenForm } from "@/app/admin/(protected)/components/assistant/AdminFrontendActionsContext";
import { CodeEditor } from "@/components/content/CodeEditor";
import {
  AlertBanner,
  Button,
  Card,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
  Toaster,
} from "@/components/ui/index.tsx";
import type { ScreenFieldSpec } from "@/lib/admin/frontendActions.ts";
import {
  argumentNames,
  CODE_TOOL_LANGUAGES,
  HTTP_METHODS,
  OUTPUT_PARSERS,
  TOOL_INPUT_TYPES,
  TOOL_KINDS,
  type CustomTool,
} from "@/lib/agents/toolTypes.ts";
import { appHref } from "@/lib/routing/subdomains.ts";
import { Check, Copy, FileJson, Upload, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import { useRef, useState } from "react";
import { deleteTool, saveTool } from "../actions";
import { DeleteButton } from "./DeleteButton";
import { EditorHeader } from "./EditorHeader";
import { SaveActions } from "./SaveActions";
import { ArgumentsFields, DefinitionSection, InputsFields } from "./ToolDefinitionSections";
import {
  addArgumentProperty,
  keyFromName,
  missingSecretIds,
  newInputField,
  parseInputsInput,
  parsePairsInput,
  parseToolForm,
  parseToolJsonToForm,
  serializeInputsForScreen,
  toolFormToJson,
  toolToForm,
  type ToolForm,
} from "./toolForm";
import { OutputFields } from "./ToolOutputSection";
import { RequestFields, type ConnectionSummary } from "./ToolRequestSection";
import { TemplateScopeProvider } from "./TemplateText";
import { TestSection } from "./ToolTestSection";

const CONFIG_TABS = ["request", "arguments", "inputs", "secrets", "output"] as const;
const CONNECTION_CONFIG_TABS: readonly ConfigTab[] = ["request", "arguments", "output"];
type ConfigTab = (typeof CONFIG_TABS)[number];

const CUSTOM_TOOL_FIELDS: Record<string, ScreenFieldSpec> = {
  name: { type: "string", description: "Display name of the custom tool (max 80 chars).", required: true },
  key: {
    type: "string",
    description:
      "Unique lowercase snake_case key (2-48 chars, starting with a letter). Auto-derived from name when creating if omitted.",
    required: true,
  },
  description: {
    type: "string",
    description: "Model-facing description explaining when to call this tool (max 1000 chars).",
    required: true,
  },
  kind: {
    type: "string",
    enum: TOOL_KINDS,
    description: "Tool kind ('http' or 'code'). Connection endpoints must use 'http'.",
  },
  enabled: { type: "boolean", description: "Whether this custom tool is active." },
  requiresApproval: { type: "boolean", description: "Whether calling this tool requires user approval." },
  argsText: {
    type: "string",
    description: "JSON Schema object string describing the arguments the model passes to the tool.",
  },
  inputs: {
    type: "array",
    items: `{ id, label, type: ${TOOL_INPUT_TYPES.join("|")}, required?, defaultValue?, description? }`,
    description:
      "Standalone tool input and secret slot declarations (rejected for connection endpoints). Use type 'secret' to declare {{secrets.<id>}} slots; never pass raw secret values.",
  },
  method: { type: "string", enum: HTTP_METHODS, description: "HTTP method for HTTP tools." },
  url: {
    type: "string",
    description: "Full https URL template for standalone tools, or leading '/' path for connection endpoints.",
  },
  headers: {
    type: "array",
    items: "{ name: string, value: string }",
    description: "HTTP headers as { name, value } rows. Reference secrets via {{secrets.<id>}} placeholders.",
  },
  query: {
    type: "array",
    items: "{ name: string, value: string }",
    description: "HTTP query parameters as { name, value } rows.",
  },
  bodyText: {
    type: "string",
    description: "Optional JSON body template string for non-GET HTTP requests (empty string clears it).",
  },
  responsePath: {
    type: "string",
    description: "Optional dot path into the JSON response, e.g. 'data.items' (empty string clears it).",
  },
  timeoutSeconds: { type: "string", description: "HTTP timeout in seconds (1 to 60), e.g. '15'." },
  language: { type: "string", enum: CODE_TOOL_LANGUAGES, description: "Language for code tools." },
  source: { type: "string", description: "Source code for code tools." },
  parser: { type: "string", enum: OUTPUT_PARSERS, description: "Output parser mode." },
  transformLanguage: {
    type: "string",
    enum: CODE_TOOL_LANGUAGES,
    description: "Language for the code output transform.",
  },
  transformSource: { type: "string", description: "Source code for the code output transform." },
  outputMode: {
    type: "string",
    enum: ["freeform", "schema"],
    description: "Whether output is freeform or validated against schemaText.",
  },
  schemaText: { type: "string", description: "JSON Schema object string used when outputMode is 'schema'." },
};
const TAB_ERROR_PREFIXES: Record<ConfigTab, string[]> = {
  request: ["http", "code", "kind"],
  arguments: ["argsSchema"],
  inputs: ["inputs"],
  secrets: [],
  output: ["output", "http.responsePath"],
};
/** Tab owning an error key: the longest matching prefix wins ("http.responsePath" → output); secret rows → secrets. */
const tabOf = (key: string, form: ToolForm) => {
  const row = /^inputs\.(\d+)\./.exec(key);
  if (row && form.inputs[Number(row[1])]?.type === "secret") return "secrets";
  let best: { tab: ConfigTab; length: number } | null = null;
  for (const [tab, prefixes] of Object.entries(TAB_ERROR_PREFIXES) as [ConfigTab, string[]][]) {
    for (const prefix of prefixes) {
      if ((key === prefix || key.startsWith(`${prefix}.`)) && prefix.length > (best?.length ?? -1)) {
        best = { tab, length: prefix.length };
      }
    }
  }
  return best?.tab;
};
const tabHasError = (errors: Record<string, string>, tab: ConfigTab, form: ToolForm) =>
  Object.keys(errors).some((key) => tabOf(key, form) === tab);

const counted = (items: unknown[]) => (items.length ? ` (${items.length})` : "");

export function ToolEditor({
  tool,
  canEdit,
  codeConfigured,
  connection,
}: {
  tool: CustomTool | null;
  canEdit: boolean;
  codeConfigured: boolean;
  /** Set when the tool is (or will be) an endpoint of this connection. */
  connection: ConnectionSummary | null;
}) {
  const router = useRouter();
  const backHref = appHref(connection ? `/admin/agents/connections/${connection.id}` : "/admin/agents/tools");
  const [saved, setSaved] = useState(() => toolToForm(tool, connection?.id ?? null));
  const [form, setForm] = useState(saved);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<ConfigTab>("request");
  const [jsonDialogOpen, setJsonDialogOpen] = useState(false);
  const [jsonDraft, setJsonDraft] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const jsonFileInput = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const set = (patch: Partial<ToolForm>) => {
    setForm((current) => ({ ...current, ...patch }));
    setErrors({});
  };

  const availableTabs: readonly ConfigTab[] = connection ? CONNECTION_CONFIG_TABS : CONFIG_TABS;

  useEditableScreenForm({
    screenId: "admin.customToolEditor",
    title: "Custom tool",
    description:
      "Current custom tool editor form values, connection context, available options, and validation state (secrets omitted). Declare secret input slots via inputs (type 'secret') for {{secrets.<id>}} placeholders; never set raw secret values.",
    fields: CUSTOM_TOOL_FIELDS,
    canEdit,
    busy: saving,
    form,
    saved,
    setForm,
    errors,
    onMutate: () => setErrors({}),
    activeTab: { current: tab, allowed: availableTabs, set: (next) => setTab(next as ConfigTab) },
    rejectedFields:
      connection !== null ? { inputs: "connection endpoints inherit inputs from their connection." } : undefined,
    serializeForm: (current) => ({
      key: current.key,
      name: current.name,
      description: current.description,
      kind: current.kind,
      enabled: current.enabled,
      requiresApproval: current.requiresApproval,
      argsText: current.argsText,
      inputs: serializeInputsForScreen(current.inputs),
      savedSecretIds: current.savedSecretValues,
      method: current.method,
      url: current.url,
      headers: current.headers,
      query: current.query,
      bodyText: current.bodyText,
      responsePath: current.responsePath,
      timeoutSeconds: current.timeoutSeconds,
      language: current.language,
      source: current.source,
      parser: current.parser,
      transformLanguage: current.transformLanguage,
      transformSource: current.transformSource,
      outputMode: current.outputMode,
      schemaText: current.schemaText,
    }),
    getOptions: () => ({
      kinds: connection ? (["http"] as const) : TOOL_KINDS,
      httpMethods: HTTP_METHODS,
      inputTypes: TOOL_INPUT_TYPES,
      codeLanguages: CODE_TOOL_LANGUAGES,
      outputParsers: OUTPUT_PARSERS,
      tabs: availableTabs,
    }),
    getMeta: () => ({
      mode: tool ? "edit" : "create",
      toolId: tool?.id ?? null,
      codeConfigured,
      connection: connection
        ? {
            id: connection.id,
            name: connection.name,
            baseUrl: connection.baseUrl,
            inputs: connection.inputs.map((field) => ({
              id: field.id,
              label: field.label,
              type: field.type,
              required: field.required,
              defaultValue: field.type === "secret" ? null : field.defaultValue,
              description: field.description,
            })),
            savedSecretIds: connection.savedSecretValues,
          }
        : null,
    }),
    fieldParsers: {
      timeoutSeconds: (raw, { rejected }) => {
        if (typeof raw === "string") return { ok: true, value: raw };
        if (typeof raw === "number" && Number.isFinite(raw)) return { ok: true, value: String(raw) };
        rejected.push("timeoutSeconds: expected a string or finite number.");
        return { ok: false };
      },
      kind: (raw, { rejected }) => {
        if (connection !== null && raw === "code") {
          rejected.push("kind: connection endpoints must be HTTP tools.");
          return { ok: false };
        }
        if (typeof raw === "string" && (TOOL_KINDS as readonly string[]).includes(raw)) {
          return { ok: true, value: raw as ToolForm["kind"] };
        }
        rejected.push("kind: invalid tool kind.");
        return { ok: false };
      },
      inputs: (raw, { form: current, rejected }) => {
        const parsed = parseInputsInput(raw, current.inputs, rejected);
        return parsed !== null ? { ok: true, value: parsed } : { ok: false };
      },
      headers: (raw, { rejected }) => {
        const parsed = parsePairsInput(raw, "headers", rejected);
        return parsed !== null ? { ok: true, value: parsed } : { ok: false };
      },
      query: (raw, { rejected }) => {
        const parsed = parsePairsInput(raw, "query", rejected);
        return parsed !== null ? { ok: true, value: parsed } : { ok: false };
      },
    },
    applyPatch: (current, patch, changedKeys, mode) => {
      const next: ToolForm = { ...current, ...patch };
      if (
        mode === "set" &&
        !tool &&
        changedKeys.includes("name") &&
        !changedKeys.includes("key") &&
        current.key === ""
      ) {
        const suggestedKey = keyFromName(next.name);
        if (suggestedKey) {
          next.key = suggestedKey;
          changedKeys.push("key");
        }
      }
      if (next.outputMode === "schema" && next.parser !== "code" && next.parser !== "json") {
        next.parser = "json";
        if (mode === "set" && !changedKeys.includes("parser")) changedKeys.push("parser");
      }
      return next;
    },
    preserveOnDiscard: (current, savedForm) => ({ ...savedForm, secretValues: current.secretValues }),
    validate: (nextForm) => {
      const parsed = parseToolForm(nextForm);
      return parsed.ok ? undefined : parsed.errors;
    },
    note: (nextForm) => {
      const missing = connection ? [] : missingSecretIds(nextForm);
      const reminder =
        missing.length > 0
          ? ` Remind the admin to paste secret values for (${missing.join(", ")}) in the Secrets tab.`
          : "";
      return `Custom tool form updated on screen.${reminder} Ask the admin to review and click Save.`;
    },
  });

  async function save() {
    const parsed = parseToolForm(form);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      const first = (Object.keys(TAB_ERROR_PREFIXES) as ConfigTab[]).find((name) =>
        tabHasError(parsed.errors, name, form),
      );
      if (first) setTab(first);
      toast.error("Some fields need attention. Tabs with a red dot have errors.");
      return;
    }
    setSaving(true);
    try {
      const result = await saveTool(tool?.id ?? null, parsed.input);
      if (!result.ok) {
        setErrors(result.fieldErrors ?? {});
        toast.error(result.error);
        return;
      }
      toast.success("Custom tool saved.");
      if (!tool) {
        router.replace(appHref(`/admin/agents/tools/${(result.data as CustomTool).id}`));
        return;
      }
      // Typed shared values are now stored; the browser only keeps which ones exist.
      const next = { ...form, secretValues: {}, savedSecretValues: (result.data as CustomTool).savedSecretValues };
      setSaved(next);
      setForm(next);
      router.refresh();
    } catch {
      toast.error("Unable to save the tool. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(): Promise<string | null> {
    if (!tool) return null;
    const result = await deleteTool(tool.id);
    if (!result.ok) return result.error;
    router.replace(backHref);
    return null;
  }

  function openJsonImport() {
    setJsonError(null);
    setJsonDraft("");
    setJsonDialogOpen(true);
  }

  async function handleJsonFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 1_000_000) {
      setJsonError("The file is too large (1 MB max).");
      return;
    }
    setJsonDraft(await file.text());
    setJsonError(null);
  }

  async function copyCurrentToolJson() {
    try {
      await navigator.clipboard.writeText(toolFormToJson(form));
      setCopiedJson(true);
      toast.success("Copied current tool JSON.");
      window.setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  function applyJsonImport() {
    const result = parseToolJsonToForm(jsonDraft, form, { isConnectionEndpoint: Boolean(connection) });
    if (!result.ok) {
      setJsonError(result.error);
      return;
    }
    setForm(result.form);
    const validated = parseToolForm(result.form);
    if (!validated.ok) {
      setErrors(validated.errors);
      const firstErrorTab = (Object.keys(TAB_ERROR_PREFIXES) as ConfigTab[]).find((name) =>
        tabHasError(validated.errors, name, result.form),
      );
      if (firstErrorTab) setTab(firstErrorTab);
    } else {
      setErrors({});
      setTab("request");
    }
    setJsonDialogOpen(false);
    setJsonError(null);
    toast.success("Filled form from JSON. Review the fields and click Save changes.");
    for (const warning of result.warnings) toast.warning(warning);
  }

  const section = { form, set, errors, disabled: !canEdit || saving };
  // Placeholders resolve against these names only; an endpoint reads its connection's inputs, not its own.
  const argsEditable = addArgumentProperty(form.argsText, "x") !== null;
  let declaredArgs: string[] = [];
  try {
    declaredArgs = argumentNames(JSON.parse(form.argsText) as Record<string, unknown>);
  } catch {
    // The arguments tab reports the invalid JSON.
  }
  const templateScope = {
    args: declaredArgs,
    inputs: (connection ? connection.inputs : form.inputs).map((input) => ({
      id: input.id,
      secret: input.type === "secret",
    })),
    createArg: argsEditable
      ? (name: string) => {
          const next = addArgumentProperty(form.argsText, name);
          if (next) set({ argsText: next });
        }
      : undefined,
    createInput: connection
      ? undefined
      : (id: string, secret: boolean) =>
          set({ inputs: [...form.inputs, newInputField(secret ? "secret" : "text", id)] }),
  };
  return (
    <TemplateScopeProvider value={templateScope}>
      <div className="flex h-full min-h-0 flex-col gap-5">
        <Toaster position="top-right" />
        <EditorHeader
          actions={
            canEdit ? (
              <SaveActions
                dirty={dirty}
                onDiscard={() => {
                  setForm(saved);
                  setErrors({});
                }}
                onSave={save}
                saving={saving}
              >
                <Button disabled={saving} onClick={openJsonImport} size="sm" type="button" variant="outline">
                  <FileJson aria-hidden="true" className="size-3.5" />
                  Import JSON
                </Button>
                {tool ? (
                  <DeleteButton
                    description="This permanently deletes the tool. It cannot be deleted while an agent uses it."
                    label="Delete tool"
                    name={tool.name}
                    onConfirm={remove}
                  />
                ) : null}
              </SaveActions>
            ) : null
          }
          backHref={backHref}
          backLabel={connection ? `Back to ${connection.name}` : "Back to custom tools"}
          description={canEdit ? undefined : "You can view this tool but not change it."}
          title={tool ? tool.name : connection ? `New ${connection.name} endpoint` : "New custom tool"}
        />
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain pb-2 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)] lg:overflow-hidden lg:pb-0">
          <div className="grid min-w-0 shrink-0 auto-rows-max content-start gap-5 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pb-2">
            <DefinitionSection {...section} autoKey={!tool} />
            <Card className="min-w-0 gap-0 p-0 shadow-none">
              <Tabs onValueChange={(value) => setTab(value as ConfigTab)} value={tab}>
                <TabsList className="w-full justify-start gap-4 px-4" variant="line">
                  {(
                    [
                      ["request", form.kind === "http" ? "Request" : "Code"],
                      ["arguments", "Arguments"],
                      ...(connection
                        ? []
                        : ([
                            ["inputs", `Inputs${counted(form.inputs.filter((field) => field.type !== "secret"))}`],
                            ["secrets", `Secrets${counted(form.inputs.filter((field) => field.type === "secret"))}`],
                          ] as const)),
                      ["output", "Output"],
                    ] as const
                  ).map(([value, label]) => (
                    <TabsTrigger className="flex-none px-1" key={value} value={value}>
                      {label}
                      {tabHasError(errors, value, form) ? (
                        <span
                          className="ml-1.5 size-1.5 rounded-full bg-destructive"
                          role="img"
                          aria-label="has errors"
                        />
                      ) : null}
                    </TabsTrigger>
                  ))}
                </TabsList>
                <TabsContent className="p-4" value="request">
                  <RequestFields {...section} codeConfigured={codeConfigured} connection={connection} isNew={!tool} />
                </TabsContent>
                <TabsContent className="p-4" value="arguments">
                  <ArgumentsFields {...section} />
                </TabsContent>
                <TabsContent className="p-4" value="inputs">
                  <InputsFields {...section} group="inputs" />
                </TabsContent>
                <TabsContent className="p-4" value="secrets">
                  <InputsFields {...section} group="secrets" />
                </TabsContent>
                <TabsContent className="p-4" value="output">
                  <OutputFields {...section} codeConfigured={codeConfigured} />
                </TabsContent>
              </Tabs>
            </Card>
          </div>
          <aside
            aria-label="Test the tool"
            className="min-w-0 shrink-0 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pb-2"
          >
            <TestSection
              canEdit={canEdit}
              fields={connection?.inputs}
              form={form}
              onInvalid={setErrors}
              shared={
                connection
                  ? connection.savedSecretValues
                  : [
                      ...form.savedSecretValues.filter((id) => form.secretValues[id] !== ""),
                      ...Object.keys(form.secretValues).filter((id) => form.secretValues[id]),
                    ]
              }
              toolId={tool?.id ?? null}
            />
          </aside>
        </div>

        <Dialog.Root onOpenChange={setJsonDialogOpen} open={jsonDialogOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]" />
            <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl focus:outline-none">
              <div className="flex items-start justify-between gap-4 border-b border-border bg-muted/40 px-5 py-3.5">
                <div className="min-w-0">
                  <Dialog.Title className="text-sm font-semibold text-foreground">Import tool JSON</Dialog.Title>
                  <Dialog.Description className="mt-0.5 text-xs text-muted-foreground">
                    Paste a custom tool JSON in the backend format to fill out the form. Nothing is saved until you
                    click Save changes.
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <Button aria-label="Close" size="icon-xs" type="button" variant="ghost">
                    <X aria-hidden="true" className="size-4" />
                  </Button>
                </Dialog.Close>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    accept=".json,application/json"
                    className="sr-only"
                    onChange={(event) => {
                      void handleJsonFile(event.target.files?.[0]);
                      event.target.value = "";
                    }}
                    ref={jsonFileInput}
                    tabIndex={-1}
                    type="file"
                  />
                  <Button onClick={() => jsonFileInput.current?.click()} size="xs" type="button" variant="outline">
                    <Upload aria-hidden="true" className="size-3.5" />
                    Upload .json
                  </Button>
                  <Button
                    onClick={() => {
                      setJsonDraft(toolFormToJson(form));
                      setJsonError(null);
                    }}
                    size="xs"
                    type="button"
                    variant="ghost"
                  >
                    Load current form
                  </Button>
                </div>
                <Button onClick={() => void copyCurrentToolJson()} size="xs" type="button" variant="ghost">
                  {copiedJson ? (
                    <Check aria-hidden="true" className="size-3.5 text-success" />
                  ) : (
                    <Copy aria-hidden="true" className="size-3.5" />
                  )}
                  Copy current JSON
                </Button>
              </div>

              <div className="flex h-[min(52vh,26rem)] min-h-[240px] w-full flex-col overflow-hidden bg-card">
                <CodeEditor
                  aria-label="Custom tool JSON"
                  className="min-h-0 min-w-0 flex-1"
                  fadeToolbar
                  language="json"
                  onChange={(nextValue) => {
                    setJsonDraft(nextValue);
                    setJsonError(null);
                  }}
                  placeholder={toolFormToJson(form)}
                  showLineNumbers
                  value={jsonDraft}
                />
              </div>

              {jsonError ? (
                <div className="border-t border-border px-4 py-2.5">
                  <AlertBanner variant="error">{jsonError}</AlertBanner>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-3">
                <span className="text-xs text-muted-foreground">
                  Supports camelCase (ToolInput) and snake_case (DB row) keys.
                </span>
                <div className="flex items-center gap-2">
                  <Dialog.Close asChild>
                    <Button size="sm" type="button" variant="outline">
                      Cancel
                    </Button>
                  </Dialog.Close>
                  <Button disabled={!jsonDraft.trim()} onClick={applyJsonImport} size="sm" type="button">
                    Apply to form
                  </Button>
                </div>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </TemplateScopeProvider>
  );
}

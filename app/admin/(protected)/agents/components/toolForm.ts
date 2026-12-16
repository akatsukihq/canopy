import {
  CODE_TOOL_LANGUAGES,
  DEFAULT_HTTP_TIMEOUT_MS,
  HTTP_METHODS,
  OUTPUT_PARSERS,
  TOOL_INPUT_TYPES,
  TOOL_KINDS,
  toolInputSchema,
  type CustomTool,
  type ToolInput,
} from "@/lib/agents/toolTypes.ts";
import { schemaTextError } from "./agentForm";

export type Pair = { name: string; value: string };
export type InputFieldForm = {
  /** Client-only stable key for React and drag-and-drop; stripped before saving. */
  rowKey: string;
  id: string;
  label: string;
  type: (typeof TOOL_INPUT_TYPES)[number];
  required: boolean;
  defaultValue: string;
  description: string;
};

/** Editable, text-friendly stand-in for ToolInput. */
export type ToolForm = {
  /** Set for an endpoint of a connection; fixed after creation. */
  connectionId: string | null;
  key: string;
  name: string;
  description: string;
  kind: (typeof TOOL_KINDS)[number];
  enabled: boolean;
  requiresApproval: boolean;
  argsText: string;
  inputs: InputFieldForm[];
  /** Shared secret values typed this session, by field id: "" clears a saved one, absent keeps it. */
  secretValues: Record<string, string>;
  /** Secret ids with a saved shared value (the value itself never reaches the browser). */
  savedSecretValues: string[];
  method: (typeof HTTP_METHODS)[number];
  url: string;
  headers: Pair[];
  query: Pair[];
  bodyText: string;
  responsePath: string;
  timeoutSeconds: string;
  language: (typeof CODE_TOOL_LANGUAGES)[number];
  source: string;
  parser: (typeof OUTPUT_PARSERS)[number];
  transformLanguage: (typeof CODE_TOOL_LANGUAGES)[number];
  transformSource: string;
  outputMode: "freeform" | "schema";
  schemaText: string;
};

const json = (value: unknown) => JSON.stringify(value, null, 2);
const EMPTY_OBJECT_SCHEMA = json({ type: "object", properties: {}, required: [] });
const STARTER_JS = `const { args, inputs } = JSON.parse(require("fs").readFileSync(0, "utf8"));\nconsole.log(JSON.stringify({ ok: true, args }));\n`;
const TRANSFORM_JS = `const { body } = JSON.parse(require("fs").readFileSync(0, "utf8"));\nconsole.log(JSON.stringify(JSON.parse(body)));\n`;

export const starterSource = (language: ToolForm["language"], transform = false) =>
  language === "python"
    ? transform
      ? `import json, sys\ndata = json.load(sys.stdin)\nprint(json.dumps(json.loads(data["body"])))\n`
      : `import json, sys\ndata = json.load(sys.stdin)\nprint(json.dumps({"ok": True, "args": data["args"]}))\n`
    : transform
      ? TRANSFORM_JS
      : STARTER_JS;

const words = (text: string) => text.match(/[A-Za-z0-9]+/g) ?? [];

/** "API Key" → "apiKey": an input id suggested from its label. */
export function idFromLabel(label: string): string {
  const id = words(label)
    .map((word, index) => (index ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word.toLowerCase()))
    .join("")
    .slice(0, 64);
  return /^[0-9]/.test(id) ? `n${id}` : id;
}

/** "Web Search" → "web_search": a key suggested from a name. */
export function keyFromName(name: string, max = 48): string {
  const key = words(name).join("_").toLowerCase().slice(0, max).replace(/_+$/, "");
  return /^[0-9]/.test(key) ? `k_${key}`.slice(0, max) : key;
}

/** A suggested value keeps following its source until the admin edits it by hand. */
export const follows = (current: string, previousSource: string, suggest: (source: string) => string) =>
  current === "" || current === suggest(previousSource);

/** Rows added in this session (saved rows use "row-N"); only their ids follow the label. */
export const isNewRow = (field: InputFieldForm) => !field.rowKey.startsWith("row-");

/** Rows for an input field list (tools and connections). */
export const inputsToForm = (inputs: CustomTool["inputs"]): InputFieldForm[] =>
  inputs.map((field, index) => ({
    ...field,
    rowKey: `row-${index}`,
    defaultValue: field.defaultValue ?? "",
    description: field.description ?? "",
  }));

/** Saved shape of input rows: client keys dropped, blanks to null, secrets never carry a default. */
export const inputsFromForm = (rows: InputFieldForm[]) =>
  rows.map(({ rowKey: _rowKey, ...field }) => ({
    ...field,
    defaultValue: field.type === "secret" ? null : field.defaultValue || null,
    description: field.description.trim() || null,
  }));

/** Shared values to submit, limited to current secret fields so renamed ids do not linger. */
export const sharedSecretsFromForm = (rows: InputFieldForm[], values: Record<string, string>) =>
  Object.fromEntries(
    rows.filter((field) => field.type === "secret" && field.id in values).map((field) => [field.id, values[field.id]]),
  );

/** A new input or secret row; the label starts as the id so the row is valid immediately. */
export const newInputField = (type: InputFieldForm["type"], id = ""): InputFieldForm => ({
  rowKey: crypto.randomUUID(),
  id,
  label: id,
  type,
  required: type === "secret",
  defaultValue: "",
  description: "",
});

/** Arguments schema text with a new string property, or null when the text is not an object schema we can edit. */
export function addArgumentProperty(argsText: string, name: string): string | null {
  try {
    const schema: unknown = JSON.parse(argsText);
    if (!schema || typeof schema !== "object" || Array.isArray(schema)) return null;
    const properties = (schema as { properties?: unknown }).properties ?? {};
    if (!properties || typeof properties !== "object" || Array.isArray(properties)) return null;
    return json({ ...schema, properties: { ...properties, [name]: { type: "string", description: "" } } });
  } catch {
    return null;
  }
}

export const pairsOf = (record: Record<string, string> | undefined): Pair[] =>
  Object.entries(record ?? {}).map(([name, value]) => ({ name, value }));

export function toolToForm(tool: CustomTool | null, connectionId: string | null = null): ToolForm {
  const pairs = pairsOf;
  return {
    connectionId: tool ? tool.connectionId : connectionId,
    key: tool?.key ?? "",
    name: tool?.name ?? "",
    description: tool?.description ?? "",
    kind: tool?.kind ?? "http",
    enabled: tool?.enabled ?? true,
    requiresApproval: tool?.requiresApproval ?? false,
    argsText: tool ? json(tool.argsSchema) : EMPTY_OBJECT_SCHEMA,
    inputs: inputsToForm(tool?.inputs ?? []),
    secretValues: {},
    savedSecretValues: tool?.savedSecretValues ?? [],
    method: tool?.http?.method ?? "GET",
    url: tool?.http?.url ?? "",
    headers: pairs(tool?.http?.headers),
    query: pairs(tool?.http?.query),
    bodyText: tool?.http?.body != null ? json(tool.http.body) : "",
    responsePath: tool?.http?.responsePath ?? "",
    timeoutSeconds: String((tool?.http?.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS) / 1000),
    language: tool?.code?.language ?? "javascript",
    source: tool?.code?.source ?? STARTER_JS,
    parser: tool?.output.parser ?? "auto",
    transformLanguage: tool?.output.transform?.language ?? "javascript",
    transformSource: tool?.output.transform?.source ?? TRANSFORM_JS,
    outputMode: tool?.output.schema ? "schema" : "freeform",
    schemaText: tool?.output.schema ? json(tool.output.schema) : EMPTY_OBJECT_SCHEMA,
  };
}

export const toRecord = (pairs: Pair[]) =>
  Object.fromEntries(pairs.filter((pair) => pair.name.trim()).map((pair) => [pair.name.trim(), pair.value]));

/** Strict parser for assistant-supplied { name, value } pair arrays; rejects the whole field if any row is invalid. */
export function parsePairsInput(raw: unknown, fieldName: string, rejected: string[]): Pair[] | null {
  if (!Array.isArray(raw)) {
    rejected.push(`${fieldName}: must be an array of { name, value } pairs.`);
    return null;
  }
  const pairs: Pair[] = [];
  let hasError = false;
  raw.forEach((item, index) => {
    if (
      item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      typeof (item as Record<string, unknown>).name === "string" &&
      typeof (item as Record<string, unknown>).value === "string"
    ) {
      pairs.push({
        name: (item as Record<string, unknown>).name as string,
        value: (item as Record<string, unknown>).value as string,
      });
    } else {
      hasError = true;
      rejected.push(`${fieldName}[${index}]: expected { name, value } strings.`);
    }
  });
  return hasError ? null : pairs;
}

/** Strict parser for assistant-supplied tool/connection input rows; rejects the whole field if any row is invalid. */
export function parseInputsInput(
  raw: unknown,
  existing: readonly InputFieldForm[],
  rejected: string[],
): InputFieldForm[] | null {
  if (!Array.isArray(raw)) {
    rejected.push("inputs: must be an array of input field definitions.");
    return null;
  }
  const existingRowKeyById = new Map(existing.map((field) => [field.id, field.rowKey]));
  const usedRowKeys = new Set<string>();
  const nextInputs: InputFieldForm[] = [];
  let hasError = false;

  raw.forEach((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      hasError = true;
      rejected.push(`inputs[${index}]: expected an object.`);
      return;
    }
    const record = item as Record<string, unknown>;
    if (
      typeof record.id !== "string" ||
      typeof record.label !== "string" ||
      typeof record.type !== "string" ||
      !(TOOL_INPUT_TYPES as readonly string[]).includes(record.type)
    ) {
      hasError = true;
      rejected.push(`inputs[${index}]: requires string id, string label, and valid type.`);
      return;
    }
    const type = record.type as InputFieldForm["type"];
    const existingRowKey = existingRowKeyById.get(record.id);
    const rowKey = existingRowKey && !usedRowKeys.has(existingRowKey) ? existingRowKey : crypto.randomUUID();
    usedRowKeys.add(rowKey);

    nextInputs.push({
      rowKey,
      id: record.id,
      label: record.label,
      type,
      required: typeof record.required === "boolean" ? record.required : type === "secret",
      defaultValue: type === "secret" ? "" : typeof record.defaultValue === "string" ? record.defaultValue : "",
      description: typeof record.description === "string" ? record.description : "",
    });
  });

  return hasError ? null : nextInputs;
}

/** Non-secret projection of input rows for assistant screen snapshots. */
export const serializeInputsForScreen = (inputs: readonly InputFieldForm[]) =>
  inputs.map((field) => ({
    id: field.id,
    label: field.label,
    type: field.type,
    required: field.required,
    defaultValue: field.type === "secret" ? null : field.defaultValue,
    description: field.description,
  }));

/** Secret slot IDs that currently have neither a saved value (not cleared) nor a typed session value. */
export function missingSecretIds(form: Pick<ToolForm, "inputs" | "savedSecretValues" | "secretValues">): string[] {
  const present = new Set([
    ...form.savedSecretValues.filter((id) => form.secretValues[id] !== ""),
    ...Object.keys(form.secretValues).filter((id) => Boolean(form.secretValues[id])),
  ]);
  return form.inputs.filter((field) => field.type === "secret" && !present.has(field.id)).map((field) => field.id);
}

function parseJson(text: string, key: string, errors: Record<string, string>): unknown {
  const error = schemaTextError(text);
  if (error) {
    errors[key] = error;
    return undefined;
  }
  return JSON.parse(text);
}

/** Parses the form into a validated payload, or per-field messages keyed by dot path (e.g. "http.url"). */
export function parseToolForm(
  form: ToolForm,
): { ok: true; input: ToolInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const argsSchema = parseJson(form.argsText, "argsSchema", errors);
  const body = form.bodyText.trim() ? parseJson(form.bodyText, "http.body", errors) : null;
  const schema = form.outputMode === "schema" ? parseJson(form.schemaText, "output.schema", errors) : null;
  const parsed = toolInputSchema.safeParse({
    key: form.key,
    name: form.name,
    description: form.description,
    kind: form.kind,
    argsSchema,
    inputs: inputsFromForm(form.inputs),
    http:
      form.kind === "http"
        ? {
            method: form.method,
            url: form.url,
            headers: toRecord(form.headers),
            query: toRecord(form.query),
            body,
            responsePath: form.responsePath.trim() || null,
            timeoutMs: Math.round(Number(form.timeoutSeconds) * 1000),
          }
        : null,
    code: form.kind === "code" ? { language: form.language, source: form.source } : null,
    output: {
      parser: form.parser,
      transform: form.parser === "code" ? { language: form.transformLanguage, source: form.transformSource } : null,
      schema,
    },
    requiresApproval: form.requiresApproval,
    enabled: form.enabled,
    connectionId: form.connectionId,
    secretValues: form.connectionId ? {} : sharedSecretsFromForm(form.inputs, form.secretValues),
  });
  if (!parsed.success)
    for (const issue of parsed.error.issues) {
      const path = issue.path.join(".");
      errors[path === "http.timeoutMs" ? "http.timeoutSeconds" : path || "form"] ??= issue.message;
    }
  return Object.keys(errors).length || !parsed.success ? { ok: false, errors } : { ok: true, input: parsed.data };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseJsonStringOrObject(
  raw: unknown,
  label: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, value: null };
    try {
      return { ok: true, value: JSON.parse(trimmed) };
    } catch {
      return { ok: false, error: `${label} is not valid JSON.` };
    }
  }
  return { ok: true, value: raw };
}

function parsePairsOrRecord(
  raw: unknown,
  fieldName: string,
): { ok: true; pairs: Pair[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, pairs: [] };
  if (Array.isArray(raw)) {
    const rejected: string[] = [];
    const pairs = parsePairsInput(raw, fieldName, rejected);
    if (!pairs) return { ok: false, error: rejected[0] ?? `${fieldName} must be an array of { name, value } pairs.` };
    return { ok: true, pairs };
  }
  if (!isPlainRecord(raw)) {
    return { ok: false, error: `${fieldName} must be an object of key-value strings.` };
  }
  const pairs: Pair[] = [];
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== "string") {
      return { ok: false, error: `${fieldName}.${k} must be a string.` };
    }
    pairs.push({ name: k, value: v });
  }
  return { ok: true, pairs };
}

/**
 * Serializes the current ToolForm into the backend ToolInput JSON shape (secret values omitted).
 */
export function toolFormToJson(form: ToolForm): string {
  const tryParse = (text: string, fallback: unknown) => {
    const trimmed = text.trim();
    if (!trimmed) return fallback;
    try {
      return JSON.parse(trimmed);
    } catch {
      return fallback;
    }
  };
  const timeoutSec = Number(form.timeoutSeconds);
  const timeoutMs =
    Number.isFinite(timeoutSec) && timeoutSec > 0 ? Math.round(timeoutSec * 1000) : DEFAULT_HTTP_TIMEOUT_MS;

  return json({
    key: form.key || "my_tool",
    name: form.name || "My custom tool",
    description: form.description || "Describe what this tool does and returns.",
    kind: form.kind,
    argsSchema: tryParse(form.argsText, { type: "object", properties: {}, required: [] }),
    inputs: form.connectionId ? [] : inputsFromForm(form.inputs),
    http:
      form.kind === "http"
        ? {
            method: form.method,
            url: form.url || (form.connectionId ? "/endpoint" : "https://api.example.com/endpoint"),
            headers: toRecord(form.headers),
            query: toRecord(form.query),
            body: form.bodyText.trim() ? tryParse(form.bodyText, null) : null,
            responsePath: form.responsePath.trim() || null,
            timeoutMs,
          }
        : null,
    code: form.kind === "code" ? { language: form.language, source: form.source } : null,
    output: {
      parser: form.parser,
      transform: form.parser === "code" ? { language: form.transformLanguage, source: form.transformSource } : null,
      schema: form.outputMode === "schema" ? tryParse(form.schemaText, null) : null,
    },
    requiresApproval: form.requiresApproval,
    enabled: form.enabled,
    connectionId: form.connectionId,
  });
}

/**
 * Parses a backend CustomTool / ToolInput JSON (camelCase or Postgres snake_case) into a ToolForm.
 * Read-only DB metadata (id, created_at, encrypted secret_values, etc.) is safely ignored.
 */
export function parseToolJsonToForm(
  rawText: string,
  currentForm: ToolForm,
  options?: { isConnectionEndpoint?: boolean },
): { ok: true; form: ToolForm; warnings: string[] } | { ok: false; error: string } {
  const trimmed = rawText.trim();
  if (!trimmed) return { ok: false, error: "Paste a JSON object to import." };

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(trimmed);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? `Invalid JSON: ${error.message}` : "Invalid JSON.",
    };
  }
  if (!isPlainRecord(parsedRaw)) {
    return { ok: false, error: "Tool JSON must be a JSON object." };
  }

  const warnings: string[] = [];
  const isConnectionEndpoint = Boolean(options?.isConnectionEndpoint || currentForm.connectionId);

  const rawHttp = parsedRaw.http;
  const rawCode = parsedRaw.code;
  const inferredKind = parsedRaw.kind !== undefined ? parsedRaw.kind : rawCode && !rawHttp ? "code" : "http";

  if (typeof inferredKind !== "string" || !(TOOL_KINDS as readonly string[]).includes(inferredKind)) {
    return { ok: false, error: `kind must be one of: ${TOOL_KINDS.join(", ")}.` };
  }
  const kind = inferredKind as ToolForm["kind"];
  if (isConnectionEndpoint && kind !== "http") {
    return { ok: false, error: 'Connection endpoints must use kind "http".' };
  }

  const name = typeof parsedRaw.name === "string" ? parsedRaw.name : currentForm.name;
  const key =
    typeof parsedRaw.key === "string"
      ? parsedRaw.key
      : typeof parsedRaw.name === "string" && !currentForm.key
        ? keyFromName(parsedRaw.name)
        : currentForm.key;
  const description = typeof parsedRaw.description === "string" ? parsedRaw.description : currentForm.description;
  const enabled = typeof parsedRaw.enabled === "boolean" ? parsedRaw.enabled : true;
  const rawRequiresApproval =
    parsedRaw.requiresApproval !== undefined ? parsedRaw.requiresApproval : parsedRaw.requires_approval;
  const requiresApproval = typeof rawRequiresApproval === "boolean" ? rawRequiresApproval : false;

  // argsSchema / args_schema
  const rawArgsSchema = parsedRaw.argsSchema !== undefined ? parsedRaw.argsSchema : parsedRaw.args_schema;
  let argsText = EMPTY_OBJECT_SCHEMA;
  if (rawArgsSchema !== undefined && rawArgsSchema !== null) {
    const parsedArgs = parseJsonStringOrObject(rawArgsSchema, "argsSchema");
    if (!parsedArgs.ok) return parsedArgs;
    if (!isPlainRecord(parsedArgs.value)) {
      return { ok: false, error: "argsSchema must be a JSON Schema object." };
    }
    argsText = json(parsedArgs.value);
  }

  // inputs
  let nextInputs: InputFieldForm[] = [];
  if (parsedRaw.inputs !== undefined && parsedRaw.inputs !== null) {
    if (isConnectionEndpoint) {
      if (Array.isArray(parsedRaw.inputs) && parsedRaw.inputs.length > 0) {
        warnings.push("Ignored inputs from JSON because connection endpoints inherit their connection's inputs.");
      }
    } else {
      if (!Array.isArray(parsedRaw.inputs)) {
        return { ok: false, error: "inputs must be an array of input field objects." };
      }
      const normalizedInputs = parsedRaw.inputs.map((entry) => {
        if (!isPlainRecord(entry)) return entry;
        return {
          ...entry,
          defaultValue: entry.defaultValue !== undefined ? entry.defaultValue : entry.default_value,
        };
      });
      const rejected: string[] = [];
      const parsedInputs = parseInputsInput(normalizedInputs, currentForm.inputs, rejected);
      if (!parsedInputs) {
        return { ok: false, error: rejected[0] ?? "Invalid inputs array." };
      }
      nextInputs = parsedInputs;
    }
  }

  // secretValues (accept plaintext string values only; ignore encrypted DB blobs safely)
  const secretValues: Record<string, string> = {};
  const rawSecretValues = parsedRaw.secretValues !== undefined ? parsedRaw.secretValues : parsedRaw.secret_values;
  if (!isConnectionEndpoint && isPlainRecord(rawSecretValues)) {
    const secretIds = new Set(nextInputs.filter((field) => field.type === "secret").map((field) => field.id));
    let skippedEncrypted = false;
    for (const [fieldId, val] of Object.entries(rawSecretValues)) {
      if (!secretIds.has(fieldId)) continue;
      if (typeof val === "string") {
        secretValues[fieldId] = val;
      } else if (val !== null) {
        skippedEncrypted = true;
      }
    }
    if (skippedEncrypted) {
      warnings.push(
        "Skipped encrypted secret values from DB JSON. Enter fresh secret values in the Secrets tab if needed.",
      );
    }
  }

  // http config
  let method: ToolForm["method"] = "GET";
  let url = "";
  let headers: Pair[] = [];
  let query: Pair[] = [];
  let bodyText = "";
  let responsePath = "";
  let timeoutSeconds = String(DEFAULT_HTTP_TIMEOUT_MS / 1000);

  if (rawHttp !== undefined && rawHttp !== null) {
    if (!isPlainRecord(rawHttp)) {
      return { ok: false, error: "http must be an object or null." };
    }
    if (rawHttp.method !== undefined) {
      const upperMethod = typeof rawHttp.method === "string" ? rawHttp.method.toUpperCase() : "";
      if (!(HTTP_METHODS as readonly string[]).includes(upperMethod)) {
        return { ok: false, error: `http.method must be one of: ${HTTP_METHODS.join(", ")}.` };
      }
      method = upperMethod as ToolForm["method"];
    }
    if (rawHttp.url !== undefined && rawHttp.url !== null) {
      if (typeof rawHttp.url !== "string") return { ok: false, error: "http.url must be a string." };
      url = rawHttp.url;
    }
    const parsedHeaders = parsePairsOrRecord(rawHttp.headers, "http.headers");
    if (!parsedHeaders.ok) return parsedHeaders;
    headers = parsedHeaders.pairs;

    const parsedQuery = parsePairsOrRecord(rawHttp.query, "http.query");
    if (!parsedQuery.ok) return parsedQuery;
    query = parsedQuery.pairs;

    if (rawHttp.body !== undefined && rawHttp.body !== null) {
      if (typeof rawHttp.body === "string") {
        const trimmedBody = rawHttp.body.trim();
        try {
          bodyText = trimmedBody ? json(JSON.parse(trimmedBody)) : "";
        } catch {
          bodyText = json(rawHttp.body);
        }
      } else {
        bodyText = json(rawHttp.body);
      }
    }

    const rawResponsePath = rawHttp.responsePath !== undefined ? rawHttp.responsePath : rawHttp.response_path;
    if (typeof rawResponsePath === "string") responsePath = rawResponsePath;

    const rawTimeoutMs = rawHttp.timeoutMs !== undefined ? rawHttp.timeoutMs : rawHttp.timeout_ms;
    if (typeof rawTimeoutMs === "number" && Number.isFinite(rawTimeoutMs) && rawTimeoutMs > 0) {
      timeoutSeconds = String(rawTimeoutMs / 1000);
    }
  } else if (kind === "http") {
    return { ok: false, error: 'http configuration object is required when kind is "http".' };
  }

  // code config
  let language: ToolForm["language"] = "javascript";
  let source = STARTER_JS;
  if (rawCode !== undefined && rawCode !== null) {
    if (!isPlainRecord(rawCode)) {
      return { ok: false, error: "code must be an object or null." };
    }
    if (rawCode.language !== undefined) {
      if (
        typeof rawCode.language !== "string" ||
        !(CODE_TOOL_LANGUAGES as readonly string[]).includes(rawCode.language)
      ) {
        return { ok: false, error: `code.language must be one of: ${CODE_TOOL_LANGUAGES.join(", ")}.` };
      }
      language = rawCode.language as ToolForm["language"];
    }
    if (typeof rawCode.source === "string") {
      source = rawCode.source;
    }
  } else if (kind === "code") {
    return { ok: false, error: 'code configuration object is required when kind is "code".' };
  }

  // output config
  let parser: ToolForm["parser"] = "auto";
  let transformLanguage: ToolForm["transformLanguage"] = "javascript";
  let transformSource = TRANSFORM_JS;
  let outputMode: ToolForm["outputMode"] = "freeform";
  let schemaText = EMPTY_OBJECT_SCHEMA;

  if (parsedRaw.output !== undefined && parsedRaw.output !== null) {
    if (!isPlainRecord(parsedRaw.output)) {
      return { ok: false, error: "output must be an object." };
    }
    const rawOutput = parsedRaw.output;
    if (rawOutput.parser !== undefined) {
      if (typeof rawOutput.parser !== "string" || !(OUTPUT_PARSERS as readonly string[]).includes(rawOutput.parser)) {
        return { ok: false, error: `output.parser must be one of: ${OUTPUT_PARSERS.join(", ")}.` };
      }
      parser = rawOutput.parser as ToolForm["parser"];
    }
    if (rawOutput.transform !== undefined && rawOutput.transform !== null) {
      if (!isPlainRecord(rawOutput.transform)) {
        return { ok: false, error: "output.transform must be an object or null." };
      }
      if (rawOutput.transform.language !== undefined) {
        if (
          typeof rawOutput.transform.language !== "string" ||
          !(CODE_TOOL_LANGUAGES as readonly string[]).includes(rawOutput.transform.language)
        ) {
          return { ok: false, error: `output.transform.language must be one of: ${CODE_TOOL_LANGUAGES.join(", ")}.` };
        }
        transformLanguage = rawOutput.transform.language as ToolForm["transformLanguage"];
      }
      if (typeof rawOutput.transform.source === "string") {
        transformSource = rawOutput.transform.source;
      }
    }
    if (rawOutput.schema !== undefined && rawOutput.schema !== null) {
      const parsedSchema = parseJsonStringOrObject(rawOutput.schema, "output.schema");
      if (!parsedSchema.ok) return parsedSchema;
      if (!isPlainRecord(parsedSchema.value)) {
        return { ok: false, error: "output.schema must be a JSON Schema object or null." };
      }
      outputMode = "schema";
      schemaText = json(parsedSchema.value);
    }
  }

  return {
    ok: true,
    warnings,
    form: {
      connectionId: currentForm.connectionId,
      key,
      name,
      description,
      kind,
      enabled,
      requiresApproval,
      argsText,
      inputs: nextInputs,
      secretValues,
      savedSecretValues: currentForm.savedSecretValues,
      method,
      url,
      headers,
      query,
      bodyText,
      responsePath,
      timeoutSeconds,
      language,
      source,
      parser,
      transformLanguage,
      transformSource,
      outputMode,
      schemaText,
    },
  };
}

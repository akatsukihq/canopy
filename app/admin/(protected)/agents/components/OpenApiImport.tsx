"use client";

import { CodeEditor } from "@/components/content/CodeEditor";
import {
  AlertBanner,
  Badge,
  Button,
  Caption,
  CheckboxControl,
  Field,
  H2,
  Input,
  Overline,
  StatusBadge,
  toast,
  Toaster,
} from "@/components/ui/index.tsx";
import type { OpenApiPreview } from "@/lib/agents/openApiImport.ts";
import { appHref } from "@/lib/routing/subdomains.ts";
import { FileCode2, Loader2, Search, Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import { importOpenApiConnection, previewOpenApiImport } from "../actions";
import { EditorHeader } from "./EditorHeader";
import { TemplateText } from "./TemplateText";

const MAX_FILE_BYTES = 5_000_000;

const HTTP_METHOD_CLASSES: Record<string, string> = {
  GET: "bg-accent text-primary",
  POST: "bg-success-soft text-success",
  PUT: "bg-status-warning-soft text-status-warning",
  PATCH: "bg-status-warning-soft text-status-warning",
  DELETE: "bg-destructive-soft text-destructive",
};

/** Imported keys are "<connection key>_<operation>"; renaming the connection re-prefixes them. */
const rekey = (key: string, from: string, to: string) =>
  key.startsWith(`${from}_`) ? `${to}${key.slice(from.length)}` : key;

function detectSpecLanguage(source: string): "json" | "yaml" {
  const trimmed = source.trimStart();
  return trimmed.startsWith("{") || trimmed.startsWith("[") ? "json" : "yaml";
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function OpenApiImport() {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState("");
  const [previewedSource, setPreviewedSource] = useState<string | null>(null);
  const [preview, setPreview] = useState<OpenApiPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [endpointFilter, setEndpointFilter] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [busy, setBusy] = useState<"preview" | "import" | null>(null);

  const language = detectSpecLanguage(source);
  const hasSource = source.trim().length > 0;
  const lineCount = hasSource ? source.split(/\r\n|\r|\n/).length : 0;
  const byteSize = hasSource ? new TextEncoder().encode(source).length : 0;
  const previewStale = Boolean(preview && previewedSource !== null && previewedSource !== source);

  async function readFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      toast.error("The file is too large (5 MB max).");
      return;
    }
    const text = await file.text();
    setSource(text);
    setPreview(null);
    setPreviewedSource(null);
    setPreviewError(null);
    setEndpointFilter("");
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void readFile(file);
  }

  async function runPreview() {
    if (!source.trim() || busy) return;
    setBusy("preview");
    setPreviewError(null);
    try {
      const result = await previewOpenApiImport(source);
      if (!result.ok) {
        setPreview(null);
        setPreviewedSource(null);
        setPreviewError(result.error);
        toast.error(result.error);
        return;
      }
      setPreview(result.data);
      setPreviewedSource(source);
      setName(result.data.connection.name);
      setKey(result.data.connection.key);
      setSelected(new Set(result.data.endpoints.filter((entry) => entry.tool).map((entry) => entry.label)));
      setEndpointFilter("");
    } catch {
      const message = "The document could not be read. Check your connection and try again.";
      setPreviewError(message);
      toast.error(message);
    } finally {
      setBusy(null);
    }
  }

  async function runImport() {
    if (!preview || previewStale) return;
    const original = preview.connection.key;
    const tools = preview.endpoints
      .filter((entry) => entry.tool && selected.has(entry.label))
      .map((entry) => ({ ...entry.tool!, key: rekey(entry.tool!.key, original, key) }));
    setBusy("import");
    try {
      const result = await importOpenApiConnection({ connection: { ...preview.connection, name, key }, tools });
      if (!result.ok) {
        const [path, message] = Object.entries(result.fieldErrors ?? {})[0] ?? [];
        toast.error(path ? `${path}: ${message}` : result.error);
        return;
      }
      toast.success(`Imported ${tools.length} endpoints.`);
      router.replace(appHref(`/admin/agents/connections/${result.data.id}`));
    } catch {
      toast.error("The import could not be saved. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  const importable = preview?.endpoints.filter((entry) => entry.tool) ?? [];
  const normalizedFilter = endpointFilter.trim().toLowerCase();
  const visibleEndpoints =
    preview && normalizedFilter
      ? preview.endpoints.filter((entry) => {
          const haystack = `${entry.label} ${entry.tool?.name ?? ""} ${entry.tool?.description ?? ""}`.toLowerCase();
          return haystack.includes(normalizedFilter);
        })
      : (preview?.endpoints ?? []);

  const toggle = (label: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(label);
    else next.delete(label);
    setSelected(next);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <Toaster position="top-right" />
      <EditorHeader
        actions={
          <Button
            disabled={!preview || previewStale || !selected.size || !name.trim() || !key.trim()}
            loading={busy === "import"}
            onClick={runImport}
          >
            {preview ? `Import ${selected.size} ${selected.size === 1 ? "endpoint" : "endpoints"}` : "Import"}
          </Button>
        }
        backHref={appHref("/admin/agents/connections")}
        backLabel="Back to connections"
        description="Creates one connection and a tool for each chosen operation. Nothing is saved until you import."
        title="Import OpenAPI"
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto rounded-xl border border-border bg-card lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:divide-x lg:divide-border lg:overflow-hidden">
        {/* Left Pane: Flush OpenAPI Document Editor */}
        <section
          aria-label="OpenAPI document"
          className={`flex min-h-[420px] min-w-0 flex-col overflow-hidden border-b border-border lg:min-h-0 lg:border-b-0 ${
            dragActive ? "ring-2 ring-primary ring-inset" : ""
          }`}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            setDragActive(false);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDrop={handleDrop}
        >
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <H2 className="text-sm font-semibold">1. Document</H2>
                {hasSource ? (
                  <Badge className="rounded-md font-mono text-[10px] uppercase" variant="secondary">
                    {language}
                  </Badge>
                ) : null}
              </div>
              <Caption className="block text-muted-foreground">
                OpenAPI 3.x, JSON or YAML. Swagger 2.0 is not supported.
              </Caption>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <input
                accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
                className="sr-only"
                onChange={(event) => {
                  void readFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
                ref={fileInput}
                tabIndex={-1}
                type="file"
              />
              <Button onClick={() => fileInput.current?.click()} size="xs" type="button" variant="outline">
                <Upload aria-hidden="true" className="size-3.5" />
                Upload file
              </Button>
              {hasSource ? (
                <Button
                  aria-label="Clear document"
                  onClick={() => {
                    setSource("");
                    setPreview(null);
                    setPreviewedSource(null);
                    setPreviewError(null);
                    setEndpointFilter("");
                  }}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  <Trash2 aria-hidden="true" className="size-3.5" />
                  Clear
                </Button>
              ) : null}
            </div>
          </div>

          <div
            className="flex min-h-[280px] min-w-0 flex-1 flex-col overflow-hidden bg-card"
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                void runPreview();
              }
            }}
          >
            <CodeEditor
              aria-label="OpenAPI document"
              className="min-h-0 min-w-0 flex-1"
              fadeToolbar
              language={language}
              onChange={(nextValue) => {
                setSource(nextValue);
                setPreviewError(null);
              }}
              placeholder={
                "openapi: 3.0.3\ninfo:\n  title: My API\nservers:\n  - url: https://api.example.com\npaths:\n  /items:\n    get:\n      summary: List items"
              }
              showLineNumbers
              value={source}
            />
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-2.5">
            <span className="text-xs text-muted-foreground">
              {previewStale ? (
                <span className="font-medium text-status-warning">Document changed. Run Preview to refresh.</span>
              ) : hasSource ? (
                <span className="font-mono text-[11px]">
                  {lineCount.toLocaleString()} {lineCount === 1 ? "line" : "lines"} · {formatByteSize(byteSize)}
                </span>
              ) : (
                "Paste a spec or drop a JSON/YAML file here (5 MB max)."
              )}
            </span>
            <Button disabled={!hasSource} loading={busy === "preview"} onClick={runPreview} size="sm" type="button">
              Preview
            </Button>
          </div>
        </section>

        {/* Right Pane: Connection Review & Mock-API-Live Style Endpoint List */}
        <section
          aria-label="Review operations"
          className="flex min-h-[420px] min-w-0 flex-col overflow-hidden lg:min-h-0"
        >
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5">
            <div className="min-w-0">
              <H2 className="text-sm font-semibold">2. Review</H2>
              <Caption className="block text-muted-foreground">
                {preview
                  ? `${importable.length} of ${preview.endpoints.length} operations can be imported. Writes start with approval on.`
                  : "Paste or upload a document on the left, then select Preview."}
              </Caption>
            </div>
          </div>

          {busy === "preview" && !preview ? (
            <div
              className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground"
              role="status"
            >
              <Loader2 aria-hidden="true" className="size-5 animate-spin text-primary" />
              <span>Parsing OpenAPI specification…</span>
            </div>
          ) : preview ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {/* Connection Fields */}
              <div className="grid shrink-0 gap-3 border-b border-border px-4 py-3.5 sm:grid-cols-2">
                <Field htmlFor="import-name" label="Connection name" required>
                  <Input
                    id="import-name"
                    maxLength={80}
                    onChange={(event) => setName(event.target.value)}
                    value={name}
                  />
                </Field>
                <Field description="Prefix of every endpoint key." htmlFor="import-key" label="Key" required>
                  <Input
                    className="font-mono"
                    id="import-key"
                    maxLength={32}
                    onChange={(event) => setKey(event.target.value)}
                    value={key}
                  />
                </Field>
              </div>

              {/* Compact Base URL & Auth Strip (LiveApiPanel pattern) */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-[2px] bg-success" />
                  <code className="truncate font-mono text-xs font-medium text-foreground">
                    <TemplateText value={preview.connection.baseUrl} />
                  </code>
                </div>
                {preview.connection.inputs.length > 0 ? (
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {preview.connection.inputs.map((field) => (
                      <Badge className="rounded-md font-mono text-[10px]" key={field.id} variant="secondary">
                        {field.label}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Warnings */}
              {preview.warnings.length > 0 ? (
                <div className="grid shrink-0 gap-2 border-b border-border px-4 py-2.5">
                  {preview.warnings.map((warning) => (
                    <AlertBanner key={warning} variant="warning">
                      {warning}
                    </AlertBanner>
                  ))}
                </div>
              ) : null}

              {/* Full-width Operations Header Strip (LiveApiPanel pattern) */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-2">
                <div className="flex items-center gap-2">
                  <Overline className="text-foreground">Operations</Overline>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {selected.size} of {importable.length} selected
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  {preview.endpoints.length > 8 ? (
                    <div className="relative w-44">
                      <Search
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                      />
                      <Input
                        aria-label="Filter operations"
                        className="h-7 pl-8 text-xs"
                        onChange={(event) => setEndpointFilter(event.target.value)}
                        placeholder="Filter endpoints…"
                        value={endpointFilter}
                      />
                    </div>
                  ) : null}
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground select-none">
                    <CheckboxControl
                      checked={
                        importable.length > 0 && selected.size === importable.length
                          ? true
                          : selected.size > 0
                            ? "indeterminate"
                            : false
                      }
                      disabled={!importable.length}
                      onCheckedChange={(checked) =>
                        setSelected(new Set(checked === true ? importable.map((entry) => entry.label) : []))
                      }
                    />
                    <span>All</span>
                  </label>
                </div>
              </div>

              {/* Full-width Scrollable Endpoint Rows (LiveApiPanel pattern) */}
              <div className="min-h-0 flex-1 overflow-y-auto">
                {visibleEndpoints.length === 0 ? (
                  <p className="p-6 text-center text-xs text-muted-foreground">
                    No operations match &ldquo;{endpointFilter}&rdquo;.
                  </p>
                ) : (
                  <ul className="divide-y divide-border/60" role="list">
                    {visibleEndpoints.map((entry) => {
                      const [rawMethod, ...rest] = entry.label.split(" ");
                      const method = (rawMethod ?? "").toUpperCase();
                      const path = rest.join(" ");
                      const methodBadgeClass = HTTP_METHOD_CLASSES[method] ?? "bg-muted text-muted-foreground";
                      const disabled = !entry.tool;
                      const isChecked = selected.has(entry.label);

                      return (
                        <li
                          className={`px-4 py-2.5 transition-colors ${
                            disabled ? "bg-muted/15 opacity-70" : "hover:bg-muted/25"
                          }`}
                          key={entry.label}
                        >
                          <label
                            className={`flex items-center justify-between gap-3 ${
                              disabled ? "cursor-not-allowed" : "cursor-pointer"
                            }`}
                          >
                            <span className="flex min-w-0 flex-1 items-center gap-2.5">
                              <CheckboxControl
                                checked={isChecked}
                                disabled={disabled}
                                onCheckedChange={(checked) => toggle(entry.label, checked === true)}
                              />
                              <span
                                className={`inline-flex w-13 shrink-0 justify-center rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${methodBadgeClass}`}
                              >
                                {method}
                              </span>
                              <span className="truncate font-mono text-xs font-medium text-foreground">{path}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-2">
                              {entry.tool ? (
                                <span className="hidden max-w-[14rem] truncate text-[11px] text-muted-foreground sm:inline">
                                  {entry.tool.name}
                                </span>
                              ) : null}
                              {entry.tool?.requiresApproval ? (
                                <StatusBadge variant="warning">Needs approval</StatusBadge>
                              ) : null}
                            </span>
                          </label>
                          {entry.tool ? (
                            <p className="mt-0.5 pl-7 text-[11px] text-muted-foreground sm:hidden">{entry.tool.name}</p>
                          ) : null}
                          {entry.error ? <p className="mt-1 pl-7 text-xs text-destructive">{entry.error}</p> : null}
                          {entry.notes.map((note) => (
                            <p className="mt-0.5 pl-7 text-xs text-muted-foreground" key={note}>
                              {note}
                            </p>
                          ))}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              {previewError ? (
                <div className="w-full max-w-md text-left">
                  <AlertBanner variant="error">{previewError}</AlertBanner>
                </div>
              ) : null}
              <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-muted/40 text-muted-foreground">
                <FileCode2 aria-hidden="true" className="size-5" />
              </div>
              <div className="max-w-sm space-y-1">
                <p className="text-sm font-medium text-foreground">No operations previewed yet</p>
                <p className="text-xs text-muted-foreground">
                  Paste or upload an OpenAPI 3.x document on the left, then select Preview to inspect the connection and
                  choose which endpoints to import.
                </p>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

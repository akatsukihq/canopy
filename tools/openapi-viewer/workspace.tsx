"use client";

import { useId, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  LoaderCircle,
  Lock,
  Play,
  Search,
  Send,
  Server,
  Square,
  Terminal,
  X,
} from "lucide-react";

import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { CopyButton, ResultView } from "@/components/ResultView";
import { ToolWorkspace, type WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  ButtonGroup,
  Caption,
  CodeBlock,
  FieldLabel,
  InlineCode,
  Input,
  Muted,
  Select,
  StatusBadge,
  Strong,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import type { ToolResult } from "@/lib/tool-framework/result";

import {
  buildEndpointCurl,
  type HttpMethod,
  type NormalizedEndpoint,
  type NormalizedMediaEntry,
  type ParsedOpenApiDocument,
} from "./openapi";

const METHOD_BADGE_CLASS: Readonly<Record<HttpMethod, string>> = {
  GET: "border-primary/30 bg-accent text-accent-foreground",
  POST: "border-success/30 bg-success-soft text-success",
  PUT: "border-warning/30 bg-warning-soft text-warning",
  PATCH: "border-status-warning/35 bg-status-warning-soft text-status-warning",
  DELETE: "border-destructive/30 bg-destructive-soft text-destructive",
  HEAD: "border-border bg-muted text-muted-foreground",
  OPTIONS: "border-border bg-muted text-muted-foreground",
  TRACE: "border-border bg-muted text-muted-foreground",
};

const FILTER_METHODS: readonly ("ALL" | HttpMethod)[] = ["ALL", "GET", "POST", "PUT", "PATCH", "DELETE"];

function statusBadgeClass(status: string): string {
  if (status.startsWith("2")) return "border-success/30 bg-success-soft text-success";
  if (status.startsWith("3")) return "border-primary/30 bg-accent text-accent-foreground";
  if (status.startsWith("4")) return "border-warning/30 bg-warning-soft text-warning";
  if (status.startsWith("5")) return "border-destructive/30 bg-destructive-soft text-destructive";
  return "border-border bg-muted text-muted-foreground";
}

function renderHighlightedPath(path: string) {
  const parts = path.split(/(\{[^}]+\})/g);
  return parts.map((part, index) =>
    part.startsWith("{") && part.endsWith("}") ? (
      <span key={index} className="rounded bg-accent px-1 py-0.5 font-semibold text-accent-foreground">
        {part}
      </span>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}

function MediaEntryView({ entry }: { entry: NormalizedMediaEntry }) {
  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <InlineCode>{entry.mediaType}</InlineCode>
          <Caption className="text-muted-foreground">{entry.typeLabel}</Caption>
        </div>
        {entry.exampleJson ? <CopyButton content={entry.exampleJson} label="Copy JSON" /> : null}
      </div>

      {entry.properties.length > 0 ? (
        <div className="overflow-x-auto rounded-md border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Field</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Description</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entry.properties.map((prop) => (
                <TableRow key={prop.name}>
                  <TableCell className="font-mono text-code">
                    <span>{prop.name}</span>
                    {prop.required ? (
                      <span className="ml-1 font-sans text-xs font-semibold text-destructive">*</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-mono text-code text-muted-foreground">{prop.type}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {prop.description ?? "—"}
                    {prop.example !== undefined ? (
                      <span className="ml-1.5 font-mono text-[11px] text-foreground">e.g. {prop.example}</span>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}

      {entry.exampleJson ? (
        <CodeBlock className="max-h-60 overflow-auto rounded-md border border-border bg-muted/40 p-3 whitespace-pre-wrap break-words">
          <SyntaxHighlight code={entry.exampleJson} language="json" />
        </CodeBlock>
      ) : null}
    </div>
  );
}

type TryItOutResponse = {
  readonly status: number;
  readonly statusText: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
  readonly headers: readonly { readonly name: string; readonly value: string }[];
  readonly body: string;
  readonly language: "json" | "xml" | "html" | "text";
};

function formatResponseSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function TryItOutPanel({
  endpoint,
  serverUrl,
  securitySchemes,
  onClose,
}: {
  endpoint: NormalizedEndpoint;
  serverUrl: string;
  securitySchemes: ParsedOpenApiDocument["securitySchemes"];
  onClose: () => void;
}) {
  const defaultBodyEntry =
    endpoint.requestBody?.content.find((entry) => entry.mediaType.includes("json")) ?? endpoint.requestBody?.content[0];
  const matchedScheme =
    endpoint.security.length > 0
      ? securitySchemes.find((scheme) => endpoint.security.includes(scheme.name))
      : undefined;

  const [baseUrl, setBaseUrl] = useState(serverUrl);
  const [paramValues, setParamValues] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const param of endpoint.parameters) {
      const key = `${param.in}:${param.name}`;
      if (param.example !== undefined) {
        initial[key] = param.example;
      } else if (param.in === "path") {
        initial[key] = param.type.includes("int") ? "101" : `sample_${param.name}`;
      } else {
        initial[key] = "";
      }
    }
    return initial;
  });
  const [authValue, setAuthValue] = useState("");
  const [bodyText, setBodyText] = useState(defaultBodyEntry?.exampleJson ?? "");
  const [sending, setSending] = useState(false);
  const [response, setResponse] = useState<TryItOutResponse | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [showHeaders, setShowHeaders] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const canHaveBody =
    Boolean(endpoint.requestBody) ||
    endpoint.method === "POST" ||
    endpoint.method === "PUT" ||
    endpoint.method === "PATCH";

  // Build live target URL from baseUrl + path & query params
  const cleanBase = baseUrl.trim().replace(/\/+$/, "");
  let resolvedPath = endpoint.path;
  for (const param of endpoint.parameters) {
    if (param.in !== "path") continue;
    const raw = paramValues[`path:${param.name}`] ?? "";
    if (raw) {
      resolvedPath = resolvedPath.replaceAll(`{${param.name}}`, encodeURIComponent(raw));
    }
  }
  const queryParts: string[] = [];
  for (const param of endpoint.parameters) {
    if (param.in !== "query") continue;
    const raw = (paramValues[`query:${param.name}`] ?? "").trim();
    if (raw) {
      queryParts.push(`${encodeURIComponent(param.name)}=${encodeURIComponent(raw)}`);
    }
  }
  const targetUrl = `${cleanBase}${resolvedPath}${queryParts.length > 0 ? `?${queryParts.join("&")}` : ""}`;

  // Build request headers
  const requestHeaders: Record<string, string> = {};
  if (defaultBodyEntry && bodyText.trim()) {
    requestHeaders["Content-Type"] = defaultBodyEntry.mediaType;
  } else if (canHaveBody && bodyText.trim()) {
    requestHeaders["Content-Type"] = "application/json";
  }
  if (authValue.trim()) {
    if (matchedScheme?.type === "apiKey" && matchedScheme.in === "header" && matchedScheme.headerName) {
      requestHeaders[matchedScheme.headerName] = authValue.trim();
    } else if (matchedScheme?.type === "http" && matchedScheme.scheme?.toLowerCase() === "basic") {
      requestHeaders["Authorization"] = authValue.trim().startsWith("Basic ")
        ? authValue.trim()
        : `Basic ${authValue.trim()}`;
    } else {
      requestHeaders["Authorization"] = authValue.trim().startsWith("Bearer ")
        ? authValue.trim()
        : `Bearer ${authValue.trim()}`;
    }
  }
  for (const param of endpoint.parameters) {
    if (param.in !== "header") continue;
    const raw = (paramValues[`header:${param.name}`] ?? "").trim();
    if (raw) requestHeaders[param.name] = raw;
  }

  // Live cURL reflecting user's inputs
  const liveCurlLines = [`curl -X ${endpoint.method} ${shellQuote(targetUrl)}`];
  for (const [name, value] of Object.entries(requestHeaders)) {
    liveCurlLines.push(`  -H ${shellQuote(`${name}: ${value}`)}`);
  }
  if (canHaveBody && bodyText.trim()) {
    liveCurlLines.push(`  -d ${shellQuote(bodyText.trim())}`);
  }
  const liveCurl = liveCurlLines.join(" \\\n");

  const authLabel =
    matchedScheme?.type === "apiKey" && matchedScheme.headerName
      ? `${matchedScheme.headerName} (${matchedScheme.name})`
      : matchedScheme?.type === "http" && matchedScheme.scheme?.toLowerCase() === "basic"
        ? `Basic Auth (${matchedScheme.name})`
        : matchedScheme
          ? `Bearer Token (${matchedScheme.name})`
          : "Authorization (Bearer token, optional)";

  async function handleSend() {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 15_000);

    setSending(true);
    setRequestError(null);
    setResponse(null);
    const startedAt = performance.now();

    try {
      const res = await fetch(targetUrl, {
        method: endpoint.method,
        headers: requestHeaders,
        body: canHaveBody && bodyText.trim() ? bodyText : undefined,
        signal: controller.signal,
      });
      const rawBody = await res.text();
      const durationMs = Math.round(performance.now() - startedAt);
      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      let formattedBody = rawBody;
      let language: TryItOutResponse["language"] = "text";

      if (contentType.includes("json") || rawBody.trim().startsWith("{") || rawBody.trim().startsWith("[")) {
        try {
          formattedBody = JSON.stringify(JSON.parse(rawBody), null, 2);
          language = "json";
        } catch {
          language = contentType.includes("json") ? "json" : "text";
        }
      } else if (contentType.includes("html")) {
        language = "html";
      } else if (contentType.includes("xml")) {
        language = "xml";
      }

      const headers: { name: string; value: string }[] = [];
      res.headers.forEach((value, name) => {
        headers.push({ name, value });
      });

      setResponse({
        status: res.status,
        statusText: res.statusText,
        durationMs,
        sizeBytes: new TextEncoder().encode(rawBody).byteLength,
        headers,
        body: formattedBody,
        language,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        setRequestError("Request cancelled or timed out after 15 seconds.");
      } else {
        const message = error instanceof Error ? error.message : "Network request failed.";
        setRequestError(
          `${message} — Browser requests require the target server to enable CORS (Access-Control-Allow-Origin). You can copy the live cURL command below to run it from your terminal.`,
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      setSending(false);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-primary/25 bg-card p-3.5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
        <div className="flex items-center gap-2">
          <Play aria-hidden="true" className="size-3.5 text-primary" />
          <Strong className="text-xs text-foreground">Try it out</Strong>
          <Caption className="text-muted-foreground">Runs directly from your browser</Caption>
        </div>
        <div className="flex items-center gap-1.5">
          <CopyButton content={liveCurl} label="Copy live cURL" />
          <Button aria-label="Close try it out" onClick={onClose} size="icon-xs" type="button" variant="ghost">
            <X aria-hidden="true" className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Target URL */}
      <div className="space-y-1.5">
        <FieldLabel className="text-[11px] text-muted-foreground">Base URL</FieldLabel>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Base server URL"
            className="h-8 flex-1 font-mono text-xs"
            onChange={(event) => setBaseUrl(event.currentTarget.value)}
            placeholder="https://api.example.com"
            value={baseUrl}
          />
          {sending ? (
            <Button onClick={() => abortRef.current?.abort()} size="xs" type="button" variant="outline">
              <Square aria-hidden="true" className="size-3" />
              Cancel
            </Button>
          ) : (
            <Button disabled={!targetUrl.trim()} onClick={() => void handleSend()} size="xs" type="button">
              <Send aria-hidden="true" className="size-3.5" />
              Send Request
            </Button>
          )}
        </div>
        <div className="truncate rounded-md border border-border/70 bg-muted/40 px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
          <span className="mr-1.5 font-semibold text-foreground">{endpoint.method}</span>
          {targetUrl}
        </div>
      </div>

      {/* Parameters */}
      {endpoint.parameters.length > 0 ? (
        <div className="space-y-2">
          <Caption className="font-semibold uppercase tracking-wide text-muted-foreground">Parameters</Caption>
          <div className="grid gap-2 @min-[30rem]:grid-cols-2">
            {endpoint.parameters.map((param) => {
              const key = `${param.in}:${param.name}`;
              return (
                <div key={key} className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] font-medium text-foreground">
                      {param.name}
                      {param.required ? <span className="ml-0.5 text-destructive">*</span> : null}
                    </span>
                    <Badge variant="tag">{param.in}</Badge>
                  </div>
                  <Input
                    aria-label={`${param.name} (${param.in})`}
                    className="h-8 font-mono text-xs"
                    onChange={(event) =>
                      setParamValues((current) => ({ ...current, [key]: event.currentTarget.value }))
                    }
                    placeholder={param.example ?? param.type}
                    value={paramValues[key] ?? ""}
                  />
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Auth */}
      <div className="space-y-1">
        <FieldLabel className="text-[11px] text-muted-foreground">{authLabel}</FieldLabel>
        <Input
          aria-label={authLabel}
          className="h-8 font-mono text-xs"
          onChange={(event) => setAuthValue(event.currentTarget.value)}
          placeholder={matchedScheme?.type === "apiKey" ? "Paste API key…" : "Paste token…"}
          type="password"
          value={authValue}
        />
      </div>

      {/* Request Body */}
      {canHaveBody ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel className="text-[11px] text-muted-foreground">Request Body</FieldLabel>
            <InlineCode className="text-[10px]">{defaultBodyEntry?.mediaType ?? "application/json"}</InlineCode>
          </div>
          <Textarea
            aria-label="Request body"
            className="min-h-28 font-mono text-xs leading-relaxed"
            onChange={(event) => setBodyText(event.currentTarget.value)}
            placeholder='{"key": "value"}'
            spellCheck={false}
            value={bodyText}
          />
        </div>
      ) : null}

      {/* Pending / Error / Response */}
      {sending ? (
        <div className="flex items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin text-primary" />
          Sending {endpoint.method} request…
        </div>
      ) : null}

      {requestError ? (
        <div
          className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span className="leading-relaxed">{requestError}</span>
        </div>
      ) : null}

      {response ? (
        <div className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${statusBadgeClass(String(response.status))}`}
              >
                {response.status} {response.statusText}
              </span>
              <Caption className="font-mono tabular-nums text-muted-foreground">{response.durationMs} ms</Caption>
              <Caption className="font-mono tabular-nums text-muted-foreground">
                {formatResponseSize(response.sizeBytes)}
              </Caption>
            </div>
            <div className="flex items-center gap-1">
              {response.headers.length > 0 ? (
                <Button onClick={() => setShowHeaders((v) => !v)} size="xs" type="button" variant="ghost">
                  {showHeaders ? "Hide headers" : `Headers (${response.headers.length})`}
                </Button>
              ) : null}
              {response.body ? <CopyButton content={response.body} iconOnly label="Copy response body" /> : null}
            </div>
          </div>

          {showHeaders && response.headers.length > 0 ? (
            <div className="max-h-36 overflow-auto rounded-md border border-border bg-card p-2 font-mono text-[11px]">
              {response.headers.map((header) => (
                <div key={header.name} className="flex gap-2">
                  <span className="shrink-0 font-semibold text-foreground">{header.name}:</span>
                  <span className="min-w-0 break-all text-muted-foreground">{header.value}</span>
                </div>
              ))}
            </div>
          ) : null}

          <CodeBlock className="max-h-64 overflow-auto rounded-md border border-border bg-card p-3 whitespace-pre-wrap break-words font-mono text-code">
            {response.body ? (
              response.language === "text" ? (
                response.body
              ) : (
                <SyntaxHighlight code={response.body} language={response.language} />
              )
            ) : (
              <span className="text-muted-foreground">(Empty response body)</span>
            )}
          </CodeBlock>
        </div>
      ) : null}
    </div>
  );
}

function EndpointCard({
  endpoint,
  expanded,
  onToggle,
  serverUrl,
  securitySchemes,
}: {
  endpoint: NormalizedEndpoint;
  expanded: boolean;
  onToggle: () => void;
  serverUrl: string;
  securitySchemes: ParsedOpenApiDocument["securitySchemes"];
}) {
  const [tryItOpen, setTryItOpen] = useState(false);
  const curl = buildEndpointCurl(endpoint, serverUrl, securitySchemes);

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
          onClick={onToggle}
          type="button"
        >
          {expanded ? (
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span
            className={`inline-flex min-w-14 shrink-0 items-center justify-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold tracking-wide ${METHOD_BADGE_CLASS[endpoint.method]}`}
          >
            {endpoint.method}
          </span>
          <span
            className={`min-w-0 truncate font-mono text-xs font-medium text-foreground ${endpoint.deprecated ? "line-through opacity-70" : ""}`}
          >
            {renderHighlightedPath(endpoint.path)}
          </span>
          {endpoint.summary ? (
            <span className="hidden min-w-0 truncate text-xs text-muted-foreground @min-[34rem]:inline">
              {endpoint.summary}
            </span>
          ) : null}
          {endpoint.deprecated ? (
            <Badge className="shrink-0" variant="outline">
              Deprecated
            </Badge>
          ) : null}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            aria-pressed={tryItOpen && expanded}
            onClick={() => {
              if (!expanded) {
                onToggle();
                setTryItOpen(true);
              } else {
                setTryItOpen((current) => !current);
              }
            }}
            size="xs"
            type="button"
            variant="outline"
          >
            <Play aria-hidden="true" className="size-3" />
            Try it
          </Button>
          <CopyButton content={curl} iconOnly label="Copy cURL" />
        </div>
      </div>

      {expanded ? (
        <div className="space-y-4 border-t border-border bg-muted/20 px-4 py-3.5">
          {tryItOpen ? (
            <TryItOutPanel
              endpoint={endpoint}
              onClose={() => setTryItOpen(false)}
              securitySchemes={securitySchemes}
              serverUrl={serverUrl}
            />
          ) : null}
          {endpoint.summary || endpoint.description || endpoint.operationId || endpoint.security.length > 0 ? (
            <div className="space-y-1.5">
              {endpoint.summary ? <Strong className="block text-sm text-foreground">{endpoint.summary}</Strong> : null}
              {endpoint.description ? (
                <Muted className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                  {endpoint.description}
                </Muted>
              ) : null}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {endpoint.operationId ? <Badge variant="tag">operationId: {endpoint.operationId}</Badge> : null}
                {endpoint.security.map((scheme) => (
                  <Badge key={scheme} variant="outline">
                    <Lock aria-hidden="true" className="size-3" />
                    {scheme}
                  </Badge>
                ))}
              </div>
            </div>
          ) : null}

          {endpoint.parameters.length > 0 ? (
            <div className="space-y-1.5">
              <Caption className="font-semibold uppercase tracking-wide text-muted-foreground">Parameters</Caption>
              <div className="overflow-x-auto rounded-lg border border-border bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>In</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Description</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {endpoint.parameters.map((param) => (
                      <TableRow key={`${param.in}:${param.name}`}>
                        <TableCell className="font-mono text-code">
                          <span>{param.name}</span>
                          {param.required ? (
                            <span className="ml-1 font-sans text-xs font-semibold text-destructive">*</span>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <Badge variant="tag">{param.in}</Badge>
                        </TableCell>
                        <TableCell className="font-mono text-code text-muted-foreground">{param.type}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {param.description ?? "—"}
                          {param.example !== undefined ? (
                            <span className="ml-1.5 font-mono text-[11px] text-foreground">e.g. {param.example}</span>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          ) : null}

          {endpoint.requestBody && endpoint.requestBody.content.length > 0 ? (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <Caption className="font-semibold uppercase tracking-wide text-muted-foreground">Request Body</Caption>
                {endpoint.requestBody.required ? <Badge variant="outline">Required</Badge> : null}
              </div>
              {endpoint.requestBody.description ? (
                <Muted className="text-xs text-muted-foreground">{endpoint.requestBody.description}</Muted>
              ) : null}
              <div className="space-y-2">
                {endpoint.requestBody.content.map((entry) => (
                  <MediaEntryView key={entry.mediaType} entry={entry} />
                ))}
              </div>
            </div>
          ) : null}

          {endpoint.responses.length > 0 ? (
            <div className="space-y-1.5">
              <Caption className="font-semibold uppercase tracking-wide text-muted-foreground">Responses</Caption>
              <div className="space-y-2">
                {endpoint.responses.map((response) => (
                  <div key={response.status} className="space-y-2 rounded-lg border border-border bg-card p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${statusBadgeClass(response.status)}`}
                      >
                        {response.status}
                      </span>
                      <span className="text-xs text-foreground">{response.description || "No description"}</span>
                    </div>
                    {response.content.map((entry) => (
                      <MediaEntryView key={`${response.status}:${entry.mediaType}`} entry={entry} />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Caption className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-wide text-muted-foreground">
                <Terminal aria-hidden="true" className="size-3.5" />
                cURL Example
              </Caption>
              <CopyButton content={curl} label="Copy cURL" />
            </div>
            <CodeBlock className="overflow-x-auto rounded-lg border border-border bg-card p-3 whitespace-pre-wrap break-all font-mono text-code">
              <SyntaxHighlight code={curl} language="bash" />
            </CodeBlock>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function OpenApiDocsPreview({ result }: { result: ToolResult }) {
  const searchId = useId();
  const serverId = useId();

  const [query, setQuery] = useState("");
  const [methodFilter, setMethodFilter] = useState<"ALL" | HttpMethod>("ALL");
  const [selectedServer, setSelectedServer] = useState("");
  const [expandedEndpoints, setExpandedEndpoints] = useState<Record<string, boolean>>({});
  const [collapsedTags, setCollapsedTags] = useState<Record<string, boolean>>({});
  const [showIssues, setShowIssues] = useState(true);

  if (result.render !== "code") {
    return <ResultView result={result} language="json" />;
  }

  let doc: ParsedOpenApiDocument;
  try {
    doc = JSON.parse(result.code) as ParsedOpenApiDocument;
  } catch {
    return <ResultView result={result} language="json" />;
  }

  if (!doc || !Array.isArray(doc.endpoints) || !Array.isArray(doc.issues)) {
    return <ResultView result={result} language="json" />;
  }

  const activeServerUrl =
    doc.servers.find((server) => server.url === selectedServer)?.url ??
    doc.servers[0]?.url ??
    "https://api.example.com";

  const normalizedQuery = query.trim().toLowerCase();
  const filteredEndpoints = doc.endpoints.filter((endpoint) => {
    if (methodFilter !== "ALL" && endpoint.method !== methodFilter) return false;
    if (!normalizedQuery) return true;
    return (
      endpoint.path.toLowerCase().includes(normalizedQuery) ||
      endpoint.method.toLowerCase().includes(normalizedQuery) ||
      (endpoint.summary?.toLowerCase().includes(normalizedQuery) ?? false) ||
      (endpoint.description?.toLowerCase().includes(normalizedQuery) ?? false) ||
      (endpoint.operationId?.toLowerCase().includes(normalizedQuery) ?? false) ||
      endpoint.tags.some((tag: string) => tag.toLowerCase().includes(normalizedQuery))
    );
  });

  // Group filtered endpoints by tag, preserving declared tag order first
  const tagDescriptions = new Map(doc.tags.map((tag) => [tag.name, tag.description]));
  const orderedTagNames: string[] = [];
  const grouped = new Map<string, NormalizedEndpoint[]>();

  for (const tag of doc.tags) {
    if (!grouped.has(tag.name)) {
      grouped.set(tag.name, []);
      orderedTagNames.push(tag.name);
    }
  }
  for (const endpoint of filteredEndpoints) {
    for (const tagName of endpoint.tags) {
      if (!grouped.has(tagName)) {
        grouped.set(tagName, []);
        orderedTagNames.push(tagName);
      }
      grouped.get(tagName)!.push(endpoint);
    }
  }
  const visibleGroups = orderedTagNames
    .map((name) => ({ name, description: tagDescriptions.get(name), endpoints: grouped.get(name) ?? [] }))
    .filter((group) => group.endpoints.length > 0);

  const errorCount = doc.issues.filter((issue) => issue.isError).length;
  const warningCount = doc.issues.length - errorCount;

  function toggleEndpoint(id: string) {
    setExpandedEndpoints((current) => ({ ...current, [id]: !current[id] }));
  }

  function setAllExpanded(expand: boolean) {
    const next: Record<string, boolean> = {};
    for (const ep of filteredEndpoints) next[ep.id] = expand;
    setExpandedEndpoints(next);
  }

  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
      {/* API Header */}
      <div className="space-y-3 border-b border-border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Strong className="text-base text-foreground">{doc.title}</Strong>
              <Badge variant="default">v{doc.version}</Badge>
              <Badge variant="tag">{doc.formatLabel}</Badge>
            </div>
            {doc.description ? (
              <Muted className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                {doc.description}
              </Muted>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">{doc.endpoints.length} endpoints</Badge>
            {doc.schemaCount > 0 ? <Badge variant="outline">{doc.schemaCount} schemas</Badge> : null}
          </div>
        </div>

        {/* Servers selector */}
        {doc.servers.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
            <Server aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            <FieldLabel className="shrink-0 text-xs text-muted-foreground" htmlFor={serverId}>
              Server
            </FieldLabel>
            {doc.servers.length > 1 ? (
              <Select
                className="min-w-0 flex-1"
                id={serverId}
                onChange={(event) => setSelectedServer(event.currentTarget.value)}
                size="xs"
                value={activeServerUrl}
              >
                {doc.servers.map((server) => (
                  <option key={server.url} value={server.url}>
                    {server.url}
                    {server.description ? ` — ${server.description}` : ""}
                  </option>
                ))}
              </Select>
            ) : (
              <InlineCode className="min-w-0 truncate text-xs">{activeServerUrl}</InlineCode>
            )}
          </div>
        ) : null}

        {/* Validation issues panel (shown only when issues exist; valid status is in header chip) */}
        {doc.issues.length > 0 ? (
          <div
            className={`rounded-lg border px-3 py-2 ${
              errorCount > 0 ? "border-destructive/30 bg-destructive-soft" : "border-warning/30 bg-warning-soft"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div
                className={`flex items-center gap-2 text-xs font-semibold ${
                  errorCount > 0 ? "text-destructive" : "text-warning"
                }`}
              >
                <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
                <span>
                  {errorCount > 0 ? `${errorCount} error${errorCount === 1 ? "" : "s"}` : ""}
                  {errorCount > 0 && warningCount > 0 ? ", " : ""}
                  {warningCount > 0 ? `${warningCount} warning${warningCount === 1 ? "" : "s"}` : ""}
                </span>
              </div>
              <Button onClick={() => setShowIssues((v) => !v)} size="xs" variant="ghost">
                {showIssues ? "Hide issues" : "Show issues"}
              </Button>
            </div>
            {showIssues ? (
              <ul className="mt-2 space-y-1 border-t border-border/50 pt-2">
                {doc.issues.map((issue, index) => (
                  <li key={`${issue.path}-${index}`} className="text-xs text-foreground">
                    <InlineCode className="mr-1.5 text-[11px]">{issue.path || "root"}</InlineCode>
                    <span>{issue.message}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Search & method filter bar */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-card/95 px-4 py-2.5 backdrop-blur-xs">
        <div className="min-w-44 flex-1">
          <FieldLabel className="sr-only" htmlFor={searchId}>
            Filter endpoints
          </FieldLabel>
          <Input
            className="h-8 text-xs"
            id={searchId}
            leadingIcon={<Search className="size-3.5" />}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Filter by path, tag, summary, or operationId…"
            value={query}
          />
        </div>
        <Select
          aria-label="Filter by HTTP method"
          className="w-32 shrink-0"
          onChange={(event) => setMethodFilter(event.currentTarget.value as "ALL" | HttpMethod)}
          size="sm"
          value={methodFilter}
        >
          {FILTER_METHODS.map((method) => (
            <option key={method} value={method}>
              {method === "ALL" ? "All methods" : method}
            </option>
          ))}
        </Select>
        <TooltipProvider>
          <ButtonGroup aria-label="Endpoint expansion controls" className="shrink-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Expand all endpoints"
                  onClick={() => setAllExpanded(true)}
                  size="icon-xs"
                  type="button"
                  variant="outline"
                >
                  <ChevronsDown aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Expand all</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Collapse all endpoints"
                  onClick={() => setAllExpanded(false)}
                  size="icon-xs"
                  type="button"
                  variant="outline"
                >
                  <ChevronsUp aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Collapse all</TooltipContent>
            </Tooltip>
          </ButtonGroup>
        </TooltipProvider>
      </div>

      {/* Endpoints grouped by tag */}
      <div className="flex-1 space-y-5 p-4">
        {visibleGroups.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-8 text-center">
            <Muted>
              {doc.endpoints.length === 0
                ? "No endpoints were found under paths."
                : "No endpoints match the current search or HTTP method filter."}
            </Muted>
          </div>
        ) : (
          visibleGroups.map((group) => {
            const collapsed = Boolean(collapsedTags[group.name]);
            return (
              <section key={group.name} className="space-y-2">
                <button
                  aria-expanded={!collapsed}
                  className="flex w-full items-center justify-between gap-2 rounded-md py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setCollapsedTags((current) => ({ ...current, [group.name]: !current[group.name] }))}
                  type="button"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {collapsed ? (
                      <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
                    ) : (
                      <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground" />
                    )}
                    <Strong className="text-sm text-foreground">{group.name}</Strong>
                    {group.description ? (
                      <Caption className="truncate text-muted-foreground">{group.description}</Caption>
                    ) : null}
                  </div>
                  <Badge variant="tag">{group.endpoints.length}</Badge>
                </button>

                {!collapsed ? (
                  <div className="space-y-2">
                    {group.endpoints.map((endpoint) => (
                      <EndpointCard
                        key={`${group.name}:${endpoint.id}`}
                        endpoint={endpoint}
                        expanded={Boolean(expandedEndpoints[endpoint.id])}
                        onToggle={() => toggleEndpoint(endpoint.id)}
                        securitySchemes={doc.securitySchemes}
                        serverUrl={activeServerUrl}
                      />
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}

export default function OpenApiViewerWorkspace(props: WorkspaceProps) {
  const verdict = props.result?.verdict;
  const resultStatusBadge = verdict ? (
    <StatusBadge variant={verdict.level === "ok" ? "success" : verdict.level === "error" ? "danger" : "warning"}>
      {verdict.label}
    </StatusBadge>
  ) : undefined;

  return (
    <ToolWorkspace
      {...props}
      renderPreview={(result) => <OpenApiDocsPreview result={result} />}
      renderResult={(result) => (
        <ResultView
          hideStats={props.spec.resultStats === "status-only"}
          language={props.spec.outputLanguage}
          result={{ ...result, verdict: undefined }}
          showLineNumbers={props.spec.outputShowLineNumbers}
        />
      )}
      resultStatusBadge={resultStatusBadge}
    />
  );
}

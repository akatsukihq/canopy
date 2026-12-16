"use client";

import { Check, CloudUpload, Copy, FileJson, Globe, Info, LoaderCircle, Lock, LogIn, Play, Send } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import type { WorkspaceSaveContext } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  CodeBlock,
  Input,
  Overline,
  Select,
  Strong,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import { parseFkTarget, type GeneratedDataset, type MockSchema, type TableSpec } from "./schema";

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
type RunnerTab = "response" | "body" | "curl" | "fetch" | "typescript";

interface ApiEndpointItem {
  readonly id: string;
  readonly group: string;
  readonly method: HttpMethod;
  readonly path: string;
  readonly displayPath: string;
  readonly description: string;
  readonly isCollection: boolean;
  readonly tableColumns: readonly string[];
  readonly sampleBody?: string;
}

interface LiveApiResponse {
  readonly status: number;
  readonly statusText: string;
  readonly durationMs: number;
  readonly totalCount: string | null;
  readonly body: string;
  readonly isJson: boolean;
  readonly url: string;
}

export interface LiveApiPanelProps {
  readonly schema: MockSchema;
  readonly dataset: GeneratedDataset;
  readonly saveContext?: WorkspaceSaveContext;
}

const HTTP_METHOD_CLASSES: Record<HttpMethod, string> = {
  GET: "bg-accent text-primary",
  POST: "bg-success-soft text-success",
  PUT: "bg-status-warning-soft text-status-warning",
  PATCH: "bg-status-warning-soft text-status-warning",
  DELETE: "bg-destructive-soft text-destructive",
};

function getPrimaryKeyColumnName(table: TableSpec): string {
  return table.columns.find((c) => c.primaryKey)?.name ?? table.columns[0]?.name ?? "id";
}

function buildEndpointsForSchema(schema: MockSchema, dataset: GeneratedDataset): ApiEndpointItem[] {
  const items: ApiEndpointItem[] = [
    {
      id: "meta:manifest",
      group: "API Discovery",
      method: "GET",
      path: "/",
      displayPath: "/",
      description: "API manifest & endpoint index",
      isCollection: false,
      tableColumns: [],
    },
    {
      id: "meta:openapi",
      group: "API Discovery",
      method: "GET",
      path: "/openapi.json",
      displayPath: "/openapi.json",
      description: "OpenAPI 3.0 specification",
      isCollection: false,
      tableColumns: [],
    },
  ];

  // Index inbound FK relationships: parentTableLower -> child table specs
  const childTablesByParent = new Map<string, { childTable: TableSpec; fkColumn: string }[]>();
  for (const childTbl of schema.tables) {
    for (const col of childTbl.columns) {
      if (col.generator !== "foreign_key") continue;
      const parsed = parseFkTarget(col.options, col.fkDistribution);
      if (!parsed) continue;
      const parentKey = parsed.table.toLowerCase();
      const bucket = childTablesByParent.get(parentKey) ?? [];
      if (!bucket.some((entry) => entry.childTable.name.toLowerCase() === childTbl.name.toLowerCase())) {
        bucket.push({ childTable: childTbl, fkColumn: col.name });
      }
      childTablesByParent.set(parentKey, bucket);
    }
  }

  for (const tbl of schema.tables) {
    const genTable =
      dataset.tables.find((t) => t.tableId === tbl.id) ??
      dataset.tables.find((t) => t.tableName.toLowerCase() === tbl.name.toLowerCase());
    const pkColName = getPrimaryKeyColumnName(tbl);
    const firstRow = genTable?.rows[0];
    const rawSampleId = firstRow?.[pkColName];
    const sampleId =
      rawSampleId !== null && rawSampleId !== undefined && String(rawSampleId).trim() !== ""
        ? encodeURIComponent(String(rawSampleId))
        : "1";
    const colNames = tbl.columns.map((c) => c.name);

    // Build realistic POST & PATCH sample payloads from the generated first row
    const nonPkCols = tbl.columns.filter((c) => !c.primaryKey);
    const postSourceCols = nonPkCols.length > 0 ? nonPkCols : tbl.columns;
    const postPayload: Record<string, unknown> = {};
    for (const col of postSourceCols) {
      postPayload[col.name] = firstRow?.[col.name] ?? null;
    }
    const patchPayload: Record<string, unknown> = {};
    for (const col of postSourceCols.slice(0, 2)) {
      patchPayload[col.name] = firstRow?.[col.name] ?? null;
    }

    items.push({
      id: `${tbl.id}:list`,
      group: tbl.name,
      method: "GET",
      path: `/${tbl.name}`,
      displayPath: `/${tbl.name}`,
      description: "List with pagination, filter & sort",
      isCollection: true,
      tableColumns: colNames,
    });

    items.push({
      id: `${tbl.id}:item`,
      group: tbl.name,
      method: "GET",
      path: `/${tbl.name}/${sampleId}`,
      displayPath: `/${tbl.name}/:id`,
      description: `Get by ${pkColName}`,
      isCollection: false,
      tableColumns: colNames,
    });

    items.push({
      id: `${tbl.id}:random`,
      group: tbl.name,
      method: "GET",
      path: `/${tbl.name}/random`,
      displayPath: `/${tbl.name}/random`,
      description: "Fetch a random record",
      isCollection: false,
      tableColumns: colNames,
    });

    const children = childTablesByParent.get(tbl.name.toLowerCase()) ?? [];
    for (const { childTable } of children) {
      items.push({
        id: `${tbl.id}:nested:${childTable.id}`,
        group: tbl.name,
        method: "GET",
        path: `/${tbl.name}/${sampleId}/${childTable.name}`,
        displayPath: `/${tbl.name}/:id/${childTable.name}`,
        description: `Nested ${childTable.name} for parent`,
        isCollection: true,
        tableColumns: childTable.columns.map((c) => c.name),
      });
    }

    items.push({
      id: `${tbl.id}:create`,
      group: tbl.name,
      method: "POST",
      path: `/${tbl.name}`,
      displayPath: `/${tbl.name}`,
      description: "Simulated create (201 Created)",
      isCollection: false,
      tableColumns: colNames,
      sampleBody: JSON.stringify(postPayload, null, 2),
    });

    items.push({
      id: `${tbl.id}:patch`,
      group: tbl.name,
      method: "PATCH",
      path: `/${tbl.name}/${sampleId}`,
      displayPath: `/${tbl.name}/:id`,
      description: "Simulated partial update",
      isCollection: false,
      tableColumns: colNames,
      sampleBody: JSON.stringify(patchPayload, null, 2),
    });

    items.push({
      id: `${tbl.id}:delete`,
      group: tbl.name,
      method: "DELETE",
      path: `/${tbl.name}/${sampleId}`,
      displayPath: `/${tbl.name}/:id`,
      description: "Simulated delete",
      isCollection: false,
      tableColumns: colNames,
    });
  }

  return items;
}

function normalizePathInput(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function toggleQueryParams(currentPath: string, paramsToToggle: readonly [string, string][]): string {
  const normalized = normalizePathInput(currentPath);
  const qIndex = normalized.indexOf("?");
  const pathname = qIndex >= 0 ? normalized.slice(0, qIndex) : normalized;
  const search = qIndex >= 0 ? normalized.slice(qIndex + 1) : "";
  const sp = new URLSearchParams(search);

  const allPresent = paramsToToggle.every(([k]) => sp.has(k));
  if (allPresent) {
    for (const [k] of paramsToToggle) sp.delete(k);
  } else {
    for (const [k, v] of paramsToToggle) sp.set(k, v);
  }

  const nextQuery = sp.toString();
  return nextQuery ? `${pathname}?${nextQuery}` : pathname;
}

function hasQueryParams(currentPath: string, keys: readonly string[]): boolean {
  const qIndex = currentPath.indexOf("?");
  if (qIndex < 0) return false;
  const sp = new URLSearchParams(currentPath.slice(qIndex + 1));
  return keys.every((k) => sp.has(k));
}

function buildCurlSnippet(fullUrl: string, method: HttpMethod, body: string): string {
  const escapedUrl = fullUrl.replaceAll("'", "'\\''");
  const isWrite = method === "POST" || method === "PUT" || method === "PATCH";
  if (!isWrite) {
    return method === "GET" ? `curl -s '${escapedUrl}'` : `curl -s -X ${method} '${escapedUrl}'`;
  }
  const trimmedBody = body.trim() || "{}";
  const escapedBody = trimmedBody.replaceAll("'", "'\\''");
  return `curl -s -X ${method} '${escapedUrl}' \\\n  -H 'Content-Type: application/json' \\\n  -d '${escapedBody}'`;
}

function buildFetchSnippet(fullUrl: string, method: HttpMethod, body: string): string {
  const isWrite = method === "POST" || method === "PUT" || method === "PATCH";
  if (method === "GET") {
    return `const res = await fetch(${JSON.stringify(fullUrl)});\nconst data = await res.json();\nconsole.log(data);`;
  }
  if (!isWrite) {
    return `const res = await fetch(${JSON.stringify(fullUrl)}, {\n  method: ${JSON.stringify(method)},\n});\nconst data = await res.json();\nconsole.log(data);`;
  }
  const formattedBody = (() => {
    try {
      return JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      return body.trim() || "{}";
    }
  })();
  const indentedBody = formattedBody
    .split("\n")
    .map((line, i) => (i === 0 ? line : `  ${line}`))
    .join("\n");
  return `const res = await fetch(${JSON.stringify(fullUrl)}, {\n  method: ${JSON.stringify(method)},\n  headers: { "Content-Type": "application/json" },\n  body: JSON.stringify(${indentedBody}),\n});\nconst data = await res.json();\nconsole.log(data);`;
}

function buildTypeScriptSnippet(fullUrl: string, method: HttpMethod, body: string): string {
  const isWrite = method === "POST" || method === "PUT" || method === "PATCH";
  if (method === "GET") {
    return `interface MockApiResponse {\n  [key: string]: unknown;\n}\n\nexport async function fetchMockData(): Promise<MockApiResponse> {\n  const response = await fetch(${JSON.stringify(fullUrl)});\n  if (!response.ok) {\n    throw new Error(\`Request failed with status \${response.status}\`);\n  }\n  return (await response.json()) as MockApiResponse;\n}`;
  }
  if (!isWrite) {
    return `export async function sendMockRequest(): Promise<Record<string, unknown>> {\n  const response = await fetch(${JSON.stringify(fullUrl)}, {\n    method: ${JSON.stringify(method)},\n  });\n  if (!response.ok) {\n    throw new Error(\`Request failed with status \${response.status}\`);\n  }\n  return (await response.json()) as Record<string, unknown>;\n}`;
  }
  const formattedBody = (() => {
    try {
      return JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      return body.trim() || "{}";
    }
  })();
  const indentedBody = formattedBody
    .split("\n")
    .map((line, i) => (i === 0 ? line : `  ${line}`))
    .join("\n");
  return `const payload = ${indentedBody};\n\nexport async function sendMockMutation(): Promise<Record<string, unknown>> {\n  const response = await fetch(${JSON.stringify(fullUrl)}, {\n    method: ${JSON.stringify(method)},\n    headers: { "Content-Type": "application/json" },\n    body: JSON.stringify(payload),\n  });\n  if (!response.ok) {\n    throw new Error(\`Request failed with status \${response.status}\`);\n  }\n  return (await response.json()) as Record<string, unknown>;\n}`;
}

export function LiveApiPanel({ schema, dataset, saveContext }: LiveApiPanelProps) {
  const isAuthenticated = Boolean(saveContext?.isAuthenticated);
  const activeSave = saveContext?.activeSave ?? null;
  const isLiveSave = Boolean(isAuthenticated && activeSave && !activeSave.isAnonymous && activeSave.slug);

  const [origin, setOrigin] = useState("");
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const slug = isLiveSave ? activeSave!.slug : "<your-save-id>";
  const displayOrigin = origin || "https://smarttools.lol";
  const baseUrl = `${displayOrigin}/api/mock/${slug}`;
  const openapiUrl = `${baseUrl}/openapi.json`;

  const endpoints = useMemo(() => buildEndpointsForSchema(schema, dataset), [schema, dataset]);
  const defaultEndpoint = useMemo(() => endpoints.find((ep) => ep.id.endsWith(":list")) ?? endpoints[0], [endpoints]);

  const [selectedEndpointId, setSelectedEndpointId] = useState<string>(() => defaultEndpoint?.id ?? "meta:manifest");
  const [reqMethod, setReqMethod] = useState<HttpMethod>(() => defaultEndpoint?.method ?? "GET");
  const [reqPath, setReqPath] = useState<string>(() => defaultEndpoint?.path ?? "/");
  const [reqBody, setReqBody] = useState<string>(() => defaultEndpoint?.sampleBody ?? "");
  const [runnerTab, setRunnerTab] = useState<RunnerTab>("response");
  const [sending, setSending] = useState(false);
  const [response, setResponse] = useState<LiveApiResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Keep selected endpoint valid when tables change
  useEffect(() => {
    if (!endpoints.some((ep) => ep.id === selectedEndpointId) && defaultEndpoint) {
      setSelectedEndpointId(defaultEndpoint.id);
      setReqMethod(defaultEndpoint.method);
      setReqPath(defaultEndpoint.path);
      setReqBody(defaultEndpoint.sampleBody ?? "");
      setResponse(null);
    }
  }, [defaultEndpoint, endpoints, selectedEndpointId]);

  const activeEndpoint = endpoints.find((ep) => ep.id === selectedEndpointId) ?? defaultEndpoint;
  const isWriteMethod = reqMethod === "POST" || reqMethod === "PUT" || reqMethod === "PATCH";
  const effectiveRunnerTab: RunnerTab = runnerTab === "body" && !isWriteMethod ? "response" : runnerTab;

  const normalizedReqPath = normalizePathInput(reqPath);
  const fullRequestUrl = normalizedReqPath === "/" ? baseUrl : `${baseUrl}${normalizedReqPath}`;
  const relativeRequestUrl = normalizedReqPath === "/" ? `/api/mock/${slug}` : `/api/mock/${slug}${normalizedReqPath}`;

  // Group endpoints for clean sidebar / preview rendering
  const endpointGroups = useMemo(() => {
    const groups: { name: string; items: ApiEndpointItem[] }[] = [];
    const map = new Map<string, ApiEndpointItem[]>();
    for (const item of endpoints) {
      let list = map.get(item.group);
      if (!list) {
        list = [];
        map.set(item.group, list);
        groups.push({ name: item.group, items: list });
      }
      list.push(item);
    }
    return groups;
  }, [endpoints]);

  // Query helper chips for GET collection requests
  const queryHelpers = useMemo(() => {
    if (reqMethod !== "GET" || !activeEndpoint?.isCollection) return [];
    const cols = activeEndpoint.tableColumns;
    const selectPreview = cols.slice(0, 2).join(",") || "id";
    const sortCol = cols[1] ?? cols[0] ?? "id";
    return [
      {
        label: "limit=5&skip=0",
        params: [
          ["limit", "5"],
          ["skip", "0"],
        ] as [string, string][],
      },
      { label: `select=${selectPreview}`, params: [["select", selectPreview]] as [string, string][] },
      {
        label: `sortBy=${sortCol}`,
        params: [
          ["sortBy", sortCol],
          ["order", "asc"],
        ] as [string, string][],
      },
      { label: "delay=500", params: [["delay", "500"]] as [string, string][] },
      { label: "_format=array", params: [["_format", "array"]] as [string, string][] },
      { label: "_status=500", params: [["_status", "500"]] as [string, string][] },
    ];
  }, [activeEndpoint?.isCollection, activeEndpoint?.tableColumns, reqMethod]);

  const curlCode = useMemo(
    () => buildCurlSnippet(fullRequestUrl, reqMethod, reqBody),
    [fullRequestUrl, reqMethod, reqBody],
  );
  const fetchCode = useMemo(
    () => buildFetchSnippet(fullRequestUrl, reqMethod, reqBody),
    [fullRequestUrl, reqMethod, reqBody],
  );
  const tsCode = useMemo(
    () => buildTypeScriptSnippet(fullRequestUrl, reqMethod, reqBody),
    [fullRequestUrl, reqMethod, reqBody],
  );

  async function copyValue(key: string, text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1600);
      toast.success(`Copied ${label}`);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  function selectEndpoint(ep: ApiEndpointItem) {
    setSelectedEndpointId(ep.id);
    setReqMethod(ep.method);
    setReqPath(ep.path);
    setReqBody(ep.sampleBody ?? "");
    if (runnerTab === "body" && ep.method !== "POST" && ep.method !== "PUT" && ep.method !== "PATCH") {
      setRunnerTab("response");
    }
  }

  async function handleSendRequest() {
    if (!isLiveSave || sending) return;
    setSending(true);
    setRunnerTab("response");
    const started = performance.now();
    try {
      const init: RequestInit = {
        method: reqMethod,
        headers: isWriteMethod ? { "Content-Type": "application/json" } : undefined,
        body: isWriteMethod ? reqBody.trim() || "{}" : undefined,
      };
      const res = await fetch(relativeRequestUrl, init);
      const durationMs = Math.max(1, Math.round(performance.now() - started));
      const rawText = await res.text();
      let formatted = rawText;
      let isJson = false;
      if (rawText.trim()) {
        try {
          formatted = JSON.stringify(JSON.parse(rawText), null, 2);
          isJson = true;
        } catch {
          formatted = rawText;
        }
      }
      setResponse({
        status: res.status,
        statusText: res.statusText || (res.ok ? "OK" : "Error"),
        durationMs,
        totalCount: res.headers.get("X-Total-Count"),
        body: formatted,
        isJson,
        url: fullRequestUrl,
      });
    } catch (err) {
      const durationMs = Math.max(1, Math.round(performance.now() - started));
      setResponse({
        status: 0,
        statusText: "Network Error",
        durationMs,
        totalCount: null,
        body: JSON.stringify(
          { error: err instanceof Error ? err.message : "Could not reach the mock API endpoint." },
          null,
          2,
        ),
        isJson: true,
        url: fullRequestUrl,
      });
    } finally {
      setSending(false);
    }
  }

  // =========================================================================
  // STATE A: Not logged in OR Logged in but not yet saved permanently
  // =========================================================================
  if (!isLiveSave) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
        {/* Full-width Publish Callout Strip */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/25 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-primary">
              <Globe aria-hidden="true" className="size-4" />
            </span>
            <div className="min-w-0 space-y-0.5">
              <Strong className="block text-sm font-semibold text-foreground">
                {!isAuthenticated ? "Publish a Live REST Mock API" : "Save your schema to activate Live API endpoints"}
              </Strong>
              <Caption className="block text-xs leading-relaxed text-muted-foreground">
                {!isAuthenticated
                  ? "Sign in and save this schema to publish permanent REST API endpoints with filtering, sorting, pagination, OpenAPI 3.0 spec, and CORS enabled."
                  : `Saving creates a permanent public or unlisted URL for all ${schema.tables.length} ${schema.tables.length === 1 ? "table" : "tables"} plus an OpenAPI 3.0 spec.`}
              </Caption>
            </div>
          </div>

          <div className="shrink-0">
            {!isAuthenticated ? (
              <Button asChild size="sm" variant="default">
                <a href={saveContext?.signInHref ?? "/auth"}>
                  <LogIn aria-hidden="true" className="size-3.5" />
                  Sign in to publish API
                </a>
              </Button>
            ) : (
              <Button onClick={() => saveContext?.onTriggerSave()} size="sm" type="button" variant="default">
                <CloudUpload aria-hidden="true" className="size-3.5" />
                Save &amp; Publish API
              </Button>
            )}
          </div>
        </div>

        {/* Full-width Endpoint Preview Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-2">
          <Overline className="text-foreground">Endpoint Preview</Overline>
          <span className="font-mono text-[11px] text-muted-foreground">
            /api/mock/&lt;slug&gt; · {endpoints.length} routes
          </span>
        </div>

        {/* Full-width Scrollable Endpoint Groups */}
        <div className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
          {endpointGroups.map((group) => (
            <div key={group.name}>
              <div className="border-b border-border/60 bg-muted/15 px-4 py-1.5">
                <Caption className="block font-mono text-[11px] font-semibold text-muted-foreground">
                  {group.name}
                </Caption>
              </div>
              <ul className="divide-y divide-border/60" role="list">
                {group.items.map((ep) => (
                  <li
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs transition-colors hover:bg-muted/20"
                    key={ep.id}
                  >
                    <span className="flex min-w-0 max-w-full items-center gap-2.5">
                      <span
                        className={`inline-flex w-13 shrink-0 justify-center rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${HTTP_METHOD_CLASSES[ep.method]}`}
                      >
                        {ep.method}
                      </span>
                      <span className="truncate font-mono text-xs text-foreground">
                        /api/mock/&lt;slug&gt;{ep.displayPath === "/" ? "" : ep.displayPath}
                      </span>
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{ep.description}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // =========================================================================
  // STATE B: Live & Published Interactive API Studio
  // =========================================================================
  const visibilityLabel =
    activeSave!.visibility === "public" ? "Public" : activeSave!.visibility === "unlisted" ? "Unlisted" : "Private";

  return (
    <div className="@container flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Compact Base URL Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-[2px] bg-success" />
          <span className="truncate font-mono text-xs font-medium text-foreground">{baseUrl}</span>
          <Badge className="shrink-0 rounded-md font-mono text-[10px]" variant="secondary">
            {activeSave!.visibility === "private" ? <Lock aria-hidden="true" className="size-2.5" /> : null}
            {visibilityLabel}
          </Badge>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {saveContext?.isDirty ? (
            <>
              <span className="rounded-md border border-status-warning/35 bg-status-warning-soft px-2 py-0.5 text-[11px] font-medium text-foreground">
                Unsaved edits
              </span>
              <Button onClick={() => saveContext.onTriggerSave()} size="xs" type="button" variant="default">
                <CloudUpload aria-hidden="true" className="size-3.5" />
                Save to update API
              </Button>
            </>
          ) : null}

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                onClick={() => void copyValue("baseUrl", baseUrl, "Base URL")}
                size="xs"
                type="button"
                variant="outline"
              >
                {copiedKey === "baseUrl" ? (
                  <Check aria-hidden="true" className="size-3.5 text-success" />
                ) : (
                  <Copy aria-hidden="true" className="size-3.5" />
                )}
                Base URL
              </Button>
            </TooltipTrigger>
            <TooltipContent>Copy {baseUrl}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                onClick={() => void copyValue("openapi", openapiUrl, "OpenAPI URL")}
                size="xs"
                type="button"
                variant="outline"
              >
                {copiedKey === "openapi" ? (
                  <Check aria-hidden="true" className="size-3.5 text-success" />
                ) : (
                  <FileJson aria-hidden="true" className="size-3.5" />
                )}
                openapi.json
              </Button>
            </TooltipTrigger>
            <TooltipContent>Copy {openapiUrl}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Private Save Visibility Info Strip */}
      {activeSave!.visibility === "private" ? (
        <div
          className="flex shrink-0 items-center gap-2 border-b border-border bg-status-warning-soft/60 px-3 py-1.5 text-xs text-foreground"
          role="status"
        >
          <Info aria-hidden="true" className="size-3.5 shrink-0 text-status-warning" />
          <span>
            Private save — callable in this browser session only. Change visibility to Unlisted or Public in Save &amp;
            share for external apps &amp; curl.
          </span>
        </div>
      ) : null}

      {/* 2-Pane Interactive API Studio */}
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden @[660px]:grid-cols-[240px_minmax(0,1fr)]">
        {/* Left: Clickable Endpoints List */}
        <nav
          aria-label="Live API endpoints"
          className="max-h-44 min-h-0 overflow-y-auto border-b border-border bg-card @[660px]:max-h-none @[660px]:border-r @[660px]:border-b-0"
        >
          <div className="divide-y divide-border">
            {endpointGroups.map((group) => (
              <div className="p-2" key={group.name}>
                <Caption className="mb-1 block px-1.5 font-mono text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                  {group.name}
                </Caption>
                <ul className="space-y-0.5" role="list">
                  {group.items.map((ep) => {
                    const isSelected = ep.id === selectedEndpointId;
                    return (
                      <li key={ep.id}>
                        <button
                          className={`flex w-full items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                            isSelected ? "bg-accent/80 text-foreground" : "text-foreground hover:bg-muted/50"
                          }`}
                          onClick={() => selectEndpoint(ep)}
                          type="button"
                        >
                          <span
                            className={`inline-flex w-11 shrink-0 justify-center rounded px-1 py-0.5 font-mono text-[9px] font-semibold ${HTTP_METHOD_CLASSES[ep.method]}`}
                          >
                            {ep.method}
                          </span>
                          <span
                            className={`min-w-0 flex-1 truncate font-mono text-[11px] ${
                              isSelected ? "font-semibold text-primary" : "text-foreground"
                            }`}
                          >
                            {ep.displayPath}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </nav>

        {/* Right: Request Runner + Response / Body / Client Snippets */}
        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden">
          {/* Request Bar */}
          <div className="shrink-0 space-y-1.5 border-b border-border bg-muted/15 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
              <div className="w-[88px] shrink-0">
                <Select
                  aria-label="HTTP method"
                  onChange={(event) => {
                    const nextMethod = event.currentTarget.value as HttpMethod;
                    setReqMethod(nextMethod);
                    if ((nextMethod === "POST" || nextMethod === "PUT" || nextMethod === "PATCH") && !reqBody.trim()) {
                      setReqBody("{\n  \n}");
                    }
                  }}
                  size="xs"
                  value={reqMethod}
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                  <option value="PATCH">PATCH</option>
                  <option value="DELETE">DELETE</option>
                </Select>
              </div>

              <div className="flex min-w-0 flex-1 items-center gap-1">
                <span className="hidden shrink-0 rounded-md border border-border bg-muted/50 px-2 py-1.5 font-mono text-[11px] text-muted-foreground @[820px]:inline">
                  /api/mock/{activeSave!.slug}
                </span>
                <Input
                  aria-label="Request path and query"
                  code
                  onChange={(event) => setReqPath(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void handleSendRequest();
                  }}
                  placeholder="/organizations?limit=5"
                  size="xs"
                  value={reqPath}
                />
              </div>

              <Button
                disabled={sending}
                onClick={() => void handleSendRequest()}
                size="xs"
                type="button"
                variant="default"
              >
                {sending ? (
                  <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
                ) : (
                  <Send aria-hidden="true" className="size-3.5" />
                )}
                {sending ? "Sending…" : "Send"}
              </Button>
            </div>

            {/* Query parameter helper chips for GET collections */}
            {queryHelpers.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1">
                {queryHelpers.map((helper) => {
                  const active = hasQueryParams(
                    reqPath,
                    helper.params.map(([k]) => k),
                  );
                  return (
                    <button
                      className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        active
                          ? "border-primary/40 bg-accent font-medium text-primary"
                          : "border-border bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground"
                      }`}
                      key={helper.label}
                      onClick={() => setReqPath((prev) => toggleQueryParams(prev, helper.params))}
                      type="button"
                    >
                      {active ? "✓ " : "+ "}
                      {helper.label}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          {/* Sub-tab Strip */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-1.5">
            <div
              aria-label="Request and response views"
              className="flex max-w-full items-center gap-1 overflow-x-auto [scrollbar-width:none]"
              role="tablist"
            >
              {(
                [
                  { id: "response", label: "Response" },
                  ...(isWriteMethod ? [{ id: "body", label: "Body" }] : []),
                  { id: "curl", label: "cURL" },
                  { id: "fetch", label: "fetch" },
                  { id: "typescript", label: "TypeScript" },
                ] as const
              ).map((tab) => {
                const isSelected = effectiveRunnerTab === tab.id;
                return (
                  <button
                    aria-selected={isSelected}
                    className={`rounded-md px-2 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isSelected
                        ? "bg-accent text-primary"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    }`}
                    key={tab.id}
                    onClick={() => setRunnerTab(tab.id as RunnerTab)}
                    role="tab"
                    type="button"
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Right contextual metadata / Copy action */}
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {effectiveRunnerTab === "response" && response ? (
                <>
                  <span
                    className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                      response.status >= 200 && response.status < 300
                        ? "bg-success-soft text-success"
                        : response.status >= 400 || response.status === 0
                          ? "bg-destructive-soft text-destructive"
                          : "bg-status-warning-soft text-status-warning"
                    }`}
                  >
                    {response.status > 0 ? `${response.status} ${response.statusText}` : response.statusText}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {response.durationMs} ms
                  </span>
                  {response.totalCount !== null ? (
                    <Badge className="rounded-md font-mono text-[10px]" variant="secondary">
                      X-Total-Count: {response.totalCount}
                    </Badge>
                  ) : null}
                  <Button
                    onClick={() => void copyValue("response", response.body, "response JSON")}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    {copiedKey === "response" ? (
                      <Check aria-hidden="true" className="size-3.5 text-success" />
                    ) : (
                      <Copy aria-hidden="true" className="size-3.5" />
                    )}
                    Copy JSON
                  </Button>
                </>
              ) : null}

              {effectiveRunnerTab === "curl" ||
              effectiveRunnerTab === "fetch" ||
              effectiveRunnerTab === "typescript" ? (
                <Button
                  onClick={() =>
                    void copyValue(
                      effectiveRunnerTab,
                      effectiveRunnerTab === "curl" ? curlCode : effectiveRunnerTab === "fetch" ? fetchCode : tsCode,
                      effectiveRunnerTab === "curl"
                        ? "cURL command"
                        : effectiveRunnerTab === "fetch"
                          ? "fetch snippet"
                          : "TypeScript snippet",
                    )
                  }
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  {copiedKey === effectiveRunnerTab ? (
                    <Check aria-hidden="true" className="size-3.5 text-success" />
                  ) : (
                    <Copy aria-hidden="true" className="size-3.5" />
                  )}
                  Copy
                </Button>
              ) : null}
            </div>
          </div>

          {/* Sub-tab Body */}
          <div className="min-h-0 flex-1 overflow-auto p-3">
            {effectiveRunnerTab === "response" ? (
              response ? (
                <CodeBlock className="m-0 min-h-full overflow-auto rounded-lg border border-border bg-muted/15 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
                  {response.body ? (
                    response.isJson ? (
                      <SyntaxHighlight code={response.body} language="json" />
                    ) : (
                      response.body
                    )
                  ) : (
                    <span className="text-muted-foreground">(Empty response body)</span>
                  )}
                </CodeBlock>
              ) : (
                <div className="flex h-full min-h-[180px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-muted/10 p-6 text-center">
                  <Play aria-hidden="true" className="size-5 text-primary" />
                  <Strong className="text-xs font-semibold text-foreground">
                    Click Send to test this live endpoint
                  </Strong>
                  <Caption className="max-w-full truncate font-mono text-[11px] text-muted-foreground sm:max-w-md">
                    {reqMethod} {fullRequestUrl}
                  </Caption>
                </div>
              )
            ) : effectiveRunnerTab === "body" ? (
              <div className="flex h-full flex-col gap-1.5">
                <Caption className="text-xs text-muted-foreground">
                  JSON request payload (simulated writes return the created or merged record without mutating the saved
                  dataset).
                </Caption>
                <Textarea
                  aria-label="Request JSON body"
                  className="min-h-[200px] flex-1 font-mono text-xs leading-relaxed"
                  onChange={(event) => setReqBody(event.currentTarget.value)}
                  value={reqBody}
                />
              </div>
            ) : effectiveRunnerTab === "curl" ? (
              <CodeBlock className="m-0 overflow-auto rounded-lg border border-border bg-muted/15 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
                <SyntaxHighlight code={curlCode} language="bash" />
              </CodeBlock>
            ) : effectiveRunnerTab === "fetch" ? (
              <CodeBlock className="m-0 overflow-auto rounded-lg border border-border bg-muted/15 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
                <SyntaxHighlight code={fetchCode} language="javascript" />
              </CodeBlock>
            ) : (
              <CodeBlock className="m-0 overflow-auto rounded-lg border border-border bg-muted/15 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
                <SyntaxHighlight code={tsCode} language="typescript" />
              </CodeBlock>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

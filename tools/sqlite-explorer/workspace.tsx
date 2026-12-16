"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Database,
  Download,
  Eye,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileUp,
  FolderOpen,
  KeyRound,
  Layers,
  LoaderCircle,
  Network,
  Play,
  Search,
  Sparkles,
  Table2,
  Terminal,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import { type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";

import { CodeEditor } from "@/components/content/CodeEditor";
import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { CopyButton, downloadResultContent } from "@/components/ResultView";
import { SplitStack } from "@/components/Stacks";
import { WorkspaceSurface } from "@/components/Surfaces";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  H3,
  Input,
  Muted,
  Overline,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  Select,
  Strong,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import { SqliteExplorerClient } from "./client";
import type { ErDiagramExportHandle } from "@/components/database/ErDiagramView";
import {
  EXPLORER_LIMITS,
  PAGE_SIZE_OPTIONS,
  formatBytes,
  quoteIdent,
  rowsToCsv,
  rowsToJson,
  splitStatements,
  type BrowseResult,
  type DatabaseSchema,
  type DbObjectInfo,
  type QueryOutcome,
  type SortDirection,
} from "./types";

const ErDiagramView = dynamic(
  () => import("@/components/database/ErDiagramView").then((module) => module.ErDiagramView),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground" role="status">
        <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
        Loading ER diagram…
      </div>
    ),
  },
);

const MAX_FILE_BYTES = 104_857_600;

type MainTab = "browse" | "query" | "er";

function sanitizeFileSlug(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "export";
}

function defaultQueryFor(obj: DbObjectInfo | null): string {
  if (!obj) {
    return "SELECT name, type\nFROM sqlite_master\nWHERE name NOT LIKE 'sqlite_%'\nORDER BY type, name;";
  }
  return `SELECT *\nFROM ${quoteIdent(obj.name)}\nLIMIT 50;`;
}

export default function SqliteExplorerWorkspace(props: WorkspaceProps) {
  const { input, onInputChange, onToolbarActionsChange } = props;
  const clientRef = useRef<SqliteExplorerClient | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const erExportRef = useRef<ErDiagramExportHandle | null>(null);
  const latestInput = useRef(input);
  latestInput.current = input;
  const lastLoadedFileRef = useRef<File | null>(null);
  const dragDepthRef = useRef(0);

  const [schema, setSchema] = useState<DatabaseSchema | null>(null);
  const [loadingDb, setLoadingDb] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [objectSearch, setObjectSearch] = useState("");
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [selectedKind, setSelectedKind] = useState<"table" | "view" | "index">("table");
  const [showDdl, setShowDdl] = useState(false);

  const [activeTab, setActiveTab] = useState<MainTab>("browse");

  // Browse Data state
  const [browseData, setBrowseData] = useState<BrowseResult | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(EXPLORER_LIMITS.defaultPageSize);
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [filterInput, setFilterInput] = useState("");
  const [appliedFilter, setAppliedFilter] = useState("");
  const [exporting, setExporting] = useState(false);

  // SQL Query state
  const [sqlText, setSqlText] = useState("");
  const sqlTextRef = useRef(sqlText);
  sqlTextRef.current = sqlText;
  const [queryRunning, setQueryRunning] = useState(false);
  const [queryOutcome, setQueryOutcome] = useState<QueryOutcome | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [resultSetTab, setResultSetTab] = useState("0");

  function getClient(): SqliteExplorerClient {
    if (!clientRef.current) {
      clientRef.current = new SqliteExplorerClient();
    }
    return clientRef.current;
  }

  useEffect(() => {
    return () => {
      clientRef.current?.dispose();
      clientRef.current = null;
    };
  }, []);

  // Debounce quick filter input for Browse Data.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedFilter(filterInput);
      setPage(1);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [filterInput]);

  function applyLoadedSchema(loaded: DatabaseSchema) {
    setSchema(loaded);
    setLoadError(null);
    setBrowseError(null);
    setQueryError(null);
    setQueryOutcome(null);
    setFilterInput("");
    setAppliedFilter("");
    setSortColumn(null);
    setSortDirection("asc");
    setPage(1);
    setShowDdl(false);

    const firstObject = loaded.tables[0] ?? loaded.views[0] ?? loaded.indexes[0] ?? null;
    if (firstObject) {
      setSelectedName(firstObject.name);
      setSelectedKind(firstObject.kind);
      setSqlText(defaultQueryFor(firstObject.kind === "index" ? null : firstObject));
      setActiveTab(firstObject.kind === "index" ? "query" : "browse");
    } else {
      setSelectedName(null);
      setSelectedKind("table");
      setSqlText(defaultQueryFor(null));
      setActiveTab("query");
    }
  }

  async function openDatabaseFile(file: File) {
    if (file.size === 0) {
      const msg = "This file is empty (0 bytes) and contains no tables.";
      setLoadError(msg);
      toast.error(msg);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      const msg = "The selected file exceeds the 100 MiB browser limit.";
      setLoadError(msg);
      toast.error(msg);
      return;
    }
    setLoadingDb(true);
    setLoadError(null);
    lastLoadedFileRef.current = file;
    try {
      const loaded = await getClient().openFile(file);
      onInputChange({ ...latestInput.current, files: [file] });
      applyLoadedSchema(loaded);
      toast.success(`Opened ${loaded.label}`);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not open this SQLite database.";
      setLoadError(message);
      toast.error(message);
    } finally {
      setLoadingDb(false);
    }
  }

  async function loadSampleDatabase() {
    setLoadingDb(true);
    setLoadError(null);
    lastLoadedFileRef.current = null;
    try {
      const loaded = await getClient().openSample();
      applyLoadedSchema(loaded);
      toast.success("Loaded sample storefront database");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not initialize the sample database.";
      setLoadError(message);
      toast.error(message);
    } finally {
      setLoadingDb(false);
    }
  }

  // Sync if a file is provided via input.files (e.g. handoff or parent dropzone).
  useEffect(() => {
    const incoming = input.files[0];
    if (incoming && incoming !== lastLoadedFileRef.current) {
      void openDatabaseFile(incoming);
    }
  }, [input.files]);

  // Resolve currently selected DB object.
  const selectedObject: DbObjectInfo | null = schema
    ? ((selectedKind === "table"
        ? schema.tables.find((item) => item.name === selectedName)
        : selectedKind === "view"
          ? schema.views.find((item) => item.name === selectedName)
          : schema.indexes.find((item) => item.name === selectedName)) ?? null)
    : null;

  // Fetch rows whenever table selection, page, sort, or filter changes.
  useEffect(() => {
    if (!schema || !selectedObject || selectedObject.kind === "index") {
      setBrowseData(null);
      return;
    }
    let cancelled = false;
    setBrowsing(true);
    setBrowseError(null);
    void getClient()
      .browseTable({
        objectName: selectedObject.name,
        page,
        pageSize,
        sortColumn,
        sortDirection,
        filter: appliedFilter,
      })
      .then((data) => {
        if (cancelled) return;
        setBrowseData(data);
        if (data.page !== page) setPage(data.page);
      })
      .catch((caught) => {
        if (cancelled) return;
        setBrowseError(caught instanceof Error ? caught.message : "Failed to load rows.");
      })
      .finally(() => {
        if (!cancelled) setBrowsing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [schema, selectedObject?.name, selectedObject?.kind, page, pageSize, sortColumn, sortDirection, appliedFilter]);

  function selectObject(obj: DbObjectInfo) {
    setSelectedName(obj.name);
    setSelectedKind(obj.kind);
    setPage(1);
    setSortColumn(null);
    setSortDirection("asc");
    setFilterInput("");
    setAppliedFilter("");
    if (obj.kind === "index") {
      setShowDdl(true);
    } else {
      setActiveTab("browse");
      setSqlText(defaultQueryFor(obj));
    }
  }

  function handleSortColumn(colName: string) {
    setPage(1);
    if (sortColumn !== colName) {
      setSortColumn(colName);
      setSortDirection("asc");
    } else if (sortDirection === "asc") {
      setSortDirection("desc");
    } else {
      setSortColumn(null);
      setSortDirection("asc");
    }
  }

  async function exportCurrentTable(format: "csv" | "json") {
    if (!selectedObject || selectedObject.kind === "index" || exporting) return;
    setExporting(true);
    try {
      const exported = await getClient().exportTable({
        objectName: selectedObject.name,
        sortColumn,
        sortDirection,
        filter: appliedFilter,
      });
      const slug = sanitizeFileSlug(selectedObject.name);
      if (format === "csv") {
        downloadResultContent(rowsToCsv(exported.columns, exported.rows), "text/csv;charset=utf-8", `${slug}.csv`);
      } else {
        downloadResultContent(
          rowsToJson(exported.columns, exported.rows),
          "application/json;charset=utf-8",
          `${slug}.json`,
        );
      }
      toast.success(
        exported.truncated
          ? `Exported first ${exported.rows.length.toLocaleString()} rows as ${format.toUpperCase()}`
          : `Exported ${exported.rows.length.toLocaleString()} rows as ${format.toUpperCase()}`,
      );
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Export failed.");
    } finally {
      setExporting(false);
    }
  }

  async function runCustomQuery(overrideSql?: string) {
    const query = (overrideSql ?? sqlText).trim();
    if (!schema || !query || queryRunning) return;
    setQueryRunning(true);
    setQueryError(null);
    try {
      const outcome = await getClient().runQuery(query);
      setQueryOutcome(outcome);
      setResultSetTab("0");
      if (outcome.schema) {
        setSchema(outcome.schema);
      }
      if (outcome.error) {
        setQueryError(`Line ${outcome.error.line}: ${outcome.error.message}`);
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Query execution failed.";
      setQueryError(message);
      toast.error(message);
    } finally {
      setQueryRunning(false);
    }
  }

  function runPresetQuery(nextSql: string) {
    sqlTextRef.current = nextSql;
    setSqlText(nextSql);
    void runCustomQuery(nextSql);
  }

  function exportQueryResult(format: "csv" | "json") {
    const sets = queryOutcome?.sets ?? [];
    const index = Math.min(Number(resultSetTab) || 0, Math.max(sets.length - 1, 0));
    const activeSet = sets[index];
    if (!activeSet) return;
    const baseName = `query-result-${index + 1}`;
    if (format === "csv") {
      downloadResultContent(rowsToCsv(activeSet.columns, activeSet.rows), "text/csv;charset=utf-8", `${baseName}.csv`);
    } else {
      downloadResultContent(
        rowsToJson(activeSet.columns, activeSet.rows),
        "application/json;charset=utf-8",
        `${baseName}.json`,
      );
    }
    toast.success(`Exported ${activeSet.rows.length.toLocaleString()} rows as ${format.toUpperCase()}`);
  }

  function openTableFromDiagram(tableName: string) {
    const match = schema?.tables.find((t) => t.name === tableName);
    if (!match) return;
    selectObject(match);
  }

  async function exportErDiagram(format: "svg" | "png") {
    const handle = erExportRef.current;
    if (!handle || !schema || exporting) return;
    const slug = sanitizeFileSlug(schema.label.replace(/\.[^.]+$/, ""));
    setExporting(true);
    try {
      if (format === "svg") {
        const svg = handle.renderSvg();
        downloadResultContent(svg, "image/svg+xml;charset=utf-8", `${slug}-er-diagram.svg`);
        toast.success("Exported ER diagram as SVG");
      } else {
        const blob = await handle.renderPngBlob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${slug}-er-diagram.png`;
        link.click();
        URL.revokeObjectURL(url);
        toast.success("Exported ER diagram as PNG (2x)");
      }
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "ER diagram export failed.");
    } finally {
      setExporting(false);
    }
  }

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`Copied ${label}`);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  // Register top workbench toolbar controls.
  useEffect(() => {
    onToolbarActionsChange?.({
      primaryActionInWorkspace: true,
      status: schema
        ? `${schema.label} · ${formatBytes(schema.sizeBytes)} · ${schema.tables.length} ${schema.tables.length === 1 ? "table" : "tables"}`
        : undefined,
      before: (
        <div className="flex items-center gap-1.5 max-md:flex-wrap">
          <Button
            disabled={loadingDb}
            onClick={() => fileInputRef.current?.click()}
            size="xs"
            type="button"
            variant={schema ? "outline" : "default"}
          >
            <FolderOpen aria-hidden="true" className="size-3.5" />
            Open .sqlite / .db file
          </Button>
          <Button
            disabled={loadingDb}
            onClick={() => void loadSampleDatabase()}
            size="xs"
            type="button"
            variant="outline"
          >
            <Sparkles aria-hidden="true" className="size-3.5" />
            Load sample database
          </Button>
        </div>
      ),
    });
    return () => onToolbarActionsChange?.(null);
  }, [loadingDb, onToolbarActionsChange, schema]);

  // Global drag-and-drop handlers for database files.
  const hasFiles = (event: DragEvent<HTMLDivElement>) => Array.from(event.dataTransfer.types).includes("Files");

  function onDragEnter(event: DragEvent<HTMLDivElement>) {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!hasFiles(event)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    const dropped = event.dataTransfer.files[0];
    if (!dropped) return;
    void openDatabaseFile(dropped);
  }

  const normalizedSearch = objectSearch.trim().toLowerCase();
  const filteredTables = (schema?.tables ?? []).filter((item) => item.name.toLowerCase().includes(normalizedSearch));
  const filteredViews = (schema?.views ?? []).filter((item) => item.name.toLowerCase().includes(normalizedSearch));
  const filteredIndexes = (schema?.indexes ?? []).filter(
    (item) =>
      item.name.toLowerCase().includes(normalizedSearch) || item.tableName.toLowerCase().includes(normalizedSearch),
  );

  const totalPages = browseData ? Math.max(1, Math.ceil(browseData.filteredRows / browseData.pageSize)) : 1;
  const pageStart = browseData && browseData.filteredRows > 0 ? (browseData.page - 1) * browseData.pageSize + 1 : 0;
  const pageEnd = browseData ? Math.min(browseData.page * browseData.pageSize, browseData.filteredRows) : 0;

  const querySets = queryOutcome?.sets ?? [];
  const activeSetIndex = Math.min(Number(resultSetTab) || 0, Math.max(querySets.length - 1, 0));
  const activeQuerySet = querySets[activeSetIndex] ?? null;

  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {/* Omit `accept` so macOS Finder never greys out `.db` / `.sqlite` / extensionless SQLite files; the worker validates the SQLite 3 magic header directly. */}
      <input
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void openDatabaseFile(file);
        }}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />

      {dragActive ? (
        <div className="pointer-events-none absolute inset-0 z-40 grid place-items-center rounded-xl border-2 border-primary bg-accent/95">
          <div className="grid max-w-md justify-items-center gap-3 px-6 text-center">
            <span className="grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm">
              <Database aria-hidden="true" className="size-6" />
            </span>
            <H3>Drop your SQLite database to inspect</H3>
            <Muted>Processed entirely inside your browser. Your database file never leaves this device.</Muted>
          </div>
        </div>
      ) : null}

      {!schema ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6 max-md:p-4">
          <div className="w-full max-w-xl rounded-xl border border-dashed border-border bg-card p-8 text-center shadow-xs max-md:p-5">
            <div className="mx-auto mb-4 grid size-14 place-items-center rounded-full bg-accent text-primary">
              {loadingDb ? (
                <LoaderCircle aria-hidden="true" className="size-7 animate-spin" />
              ) : (
                <Database aria-hidden="true" className="size-7" />
              )}
            </div>
            <H3>{loadingDb ? "Opening SQLite database…" : "Drop a SQLite database or explore a sample"}</H3>
            <Muted className="mx-auto mt-2 max-w-md">
              Inspect tables, views, indexes, and column schemas, paginate and filter rows, run custom SQL queries, and
              export CSV or JSON — completely offline in your browser.
            </Muted>

            {loadError ? (
              <div
                className="mt-4 rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive"
                role="alert"
              >
                {loadError}
              </div>
            ) : null}

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <Button disabled={loadingDb} onClick={() => fileInputRef.current?.click()} size="sm" type="button">
                <FileUp aria-hidden="true" className="size-4" />
                Choose .sqlite / .db file
              </Button>
              <Button
                disabled={loadingDb}
                onClick={() => void loadSampleDatabase()}
                size="sm"
                type="button"
                variant="outline"
              >
                <Sparkles aria-hidden="true" className="size-4" />
                Load sample database
              </Button>
            </div>

            <Caption className="mt-5 block text-muted-foreground">
              Supports <span className="font-mono">.sqlite</span>, <span className="font-mono">.sqlite3</span>,{" "}
              <span className="font-mono">.db</span>, <span className="font-mono">.db3</span>,{" "}
              <span className="font-mono">.s3db</span>, and <span className="font-mono">.sl3</span> files up to 100 MiB.
            </Caption>
          </div>
        </div>
      ) : (
        <>
          {loadError ? (
            <div
              className="flex items-center justify-between gap-3 border-b border-destructive/30 bg-destructive-soft px-4 py-2 text-xs text-destructive"
              role="alert"
            >
              <span>{loadError}</span>
              <button
                aria-label="Dismiss error"
                className="shrink-0 rounded p-0.5 text-destructive/80 hover:text-destructive"
                onClick={() => setLoadError(null)}
                type="button"
              >
                <X aria-hidden="true" className="size-3.5" />
              </button>
            </div>
          ) : null}
          <SplitStack className="min-h-0 flex-1" defaultSize={25} maxSize={42} minSize={18} presentation>
            {/* Left Sidebar: Database Objects & Schema Inspector */}
            <WorkspaceSurface
              actions={
                <Badge className="font-mono text-[10px]" variant="secondary">
                  {formatBytes(schema.sizeBytes)}
                </Badge>
              }
              className="h-full"
              purpose="source"
              title={
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Database aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                  <span className="truncate">{schema.label}</span>
                </span>
              }
            >
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="border-b border-border px-3 py-2">
                  <div className="relative">
                    <Input
                      aria-label="Filter tables, views, and indexes"
                      className={objectSearch ? "h-8 pr-7 text-xs" : "h-8 text-xs"}
                      data-suffix={objectSearch ? "true" : undefined}
                      leadingIcon={<Search className="size-3.5" />}
                      onChange={(event) => setObjectSearch(event.currentTarget.value)}
                      placeholder="Filter objects…"
                      value={objectSearch}
                    />
                    {objectSearch ? (
                      <button
                        aria-label="Clear object filter"
                        className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        onClick={() => setObjectSearch("")}
                        type="button"
                      >
                        <X aria-hidden="true" className="size-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
                  {/* Tables */}
                  <div className="mb-3">
                    <div className="flex items-center justify-between px-2 py-1">
                      <Overline className="text-[10px] text-muted-foreground">Tables</Overline>
                      <Caption className="tabular-nums text-muted-foreground">{filteredTables.length}</Caption>
                    </div>
                    {filteredTables.length === 0 ? (
                      <Caption className="block px-2 py-1 text-muted-foreground">No matching tables</Caption>
                    ) : (
                      <ul className="space-y-0.5">
                        {filteredTables.map((table) => {
                          const active = selectedKind === "table" && selectedName === table.name;
                          return (
                            <li key={table.name}>
                              <button
                                className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                                  active ? "bg-accent font-medium text-primary" : "text-foreground hover:bg-muted/60"
                                }`}
                                onClick={() => selectObject(table)}
                                type="button"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <Table2 aria-hidden="true" className="size-3.5 shrink-0 opacity-75" />
                                  <span className="truncate font-mono">{table.name}</span>
                                </span>
                                {table.rowCount !== null ? (
                                  <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                                    {table.rowCount.toLocaleString()}
                                  </span>
                                ) : null}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {/* Views */}
                  <div className="mb-3">
                    <div className="flex items-center justify-between px-2 py-1">
                      <Overline className="text-[10px] text-muted-foreground">Views</Overline>
                      <Caption className="tabular-nums text-muted-foreground">{filteredViews.length}</Caption>
                    </div>
                    {filteredViews.length === 0 ? (
                      <Caption className="block px-2 py-1 text-muted-foreground">No views</Caption>
                    ) : (
                      <ul className="space-y-0.5">
                        {filteredViews.map((view) => {
                          const active = selectedKind === "view" && selectedName === view.name;
                          return (
                            <li key={view.name}>
                              <button
                                className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                                  active ? "bg-accent font-medium text-primary" : "text-foreground hover:bg-muted/60"
                                }`}
                                onClick={() => selectObject(view)}
                                type="button"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <Eye aria-hidden="true" className="size-3.5 shrink-0 opacity-75" />
                                  <span className="truncate font-mono">{view.name}</span>
                                </span>
                                {view.rowCount !== null ? (
                                  <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                                    {view.rowCount.toLocaleString()}
                                  </span>
                                ) : null}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {/* Indexes */}
                  <div>
                    <div className="flex items-center justify-between px-2 py-1">
                      <Overline className="text-[10px] text-muted-foreground">Indexes</Overline>
                      <Caption className="tabular-nums text-muted-foreground">{filteredIndexes.length}</Caption>
                    </div>
                    {filteredIndexes.length === 0 ? (
                      <Caption className="block px-2 py-1 text-muted-foreground">No indexes</Caption>
                    ) : (
                      <ul className="space-y-0.5">
                        {filteredIndexes.map((idx) => {
                          const active = selectedKind === "index" && selectedName === idx.name;
                          return (
                            <li key={idx.name}>
                              <button
                                className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                                  active ? "bg-accent font-medium text-primary" : "text-foreground hover:bg-muted/60"
                                }`}
                                onClick={() => selectObject(idx)}
                                type="button"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <Layers aria-hidden="true" className="size-3.5 shrink-0 opacity-75" />
                                  <span className="truncate font-mono">{idx.name}</span>
                                </span>
                                <span className="shrink-0 truncate font-mono text-[10px] text-muted-foreground">
                                  {idx.tableName}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>

                {/* Column Schema Inspector */}
                {selectedObject ? (
                  <div className="max-h-[42%] shrink-0 overflow-y-auto border-t border-border bg-muted/20 p-3 max-md:max-h-64">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <Overline className="truncate text-[10px] text-muted-foreground">
                        {selectedObject.kind === "index"
                          ? "Index Definition"
                          : `Schema · ${selectedObject.columns.length} cols`}
                      </Overline>
                      {selectedObject.sql ? (
                        <Button
                          className="h-6 px-2 text-[11px]"
                          onClick={() => setShowDdl((current) => !current)}
                          size="xs"
                          type="button"
                          variant="ghost"
                        >
                          <Code2 aria-hidden="true" className="size-3" />
                          {showDdl ? "Columns" : "DDL"}
                        </Button>
                      ) : null}
                    </div>

                    {showDdl || selectedObject.kind === "index" ? (
                      <div className="relative">
                        <pre className="overflow-x-auto rounded-md border border-border bg-card p-2.5 pr-9 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground">
                          <SyntaxHighlight code={selectedObject.sql ?? "-- No DDL recorded"} language="sql" />
                        </pre>
                        {selectedObject.sql ? (
                          <div className="absolute top-1.5 right-1.5">
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span>
                                    <CopyButton content={selectedObject.sql} iconOnly label="Copy DDL" />
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent>Copy DDL</TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <ul className="space-y-1">
                        {selectedObject.columns.map((col) => (
                          <li
                            className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-card px-2 py-1 text-xs"
                            key={col.name}
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              {col.pk > 0 ? (
                                <KeyRound aria-hidden="true" className="size-3 shrink-0 text-primary" />
                              ) : null}
                              <span className="truncate font-mono font-medium text-foreground">{col.name}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1">
                              {col.notnull ? (
                                <span className="rounded bg-muted px-1 py-0.5 font-mono text-[9px] text-muted-foreground">
                                  NN
                                </span>
                              ) : null}
                              <span className="font-mono text-[10px] text-muted-foreground">{col.type || "ANY"}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
              </div>
            </WorkspaceSurface>

            {/* Main Area: Browse Data & SQL Query */}
            <Tabs
              className="flex h-full min-h-0 flex-col"
              onValueChange={(val) => setActiveTab(val as MainTab)}
              value={activeTab}
            >
              <WorkspaceSurface
                actions={
                  <div className="flex items-center gap-1.5 max-md:flex-wrap">
                    {activeTab === "browse" && selectedObject && selectedObject.kind !== "index" ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button disabled={exporting || !browseData} size="xs" type="button" variant="outline">
                            <Download aria-hidden="true" className="size-3.5" />
                            Export
                            <ChevronDown aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            disabled={exporting || !browseData}
                            onSelect={() => void exportCurrentTable("csv")}
                          >
                            <FileSpreadsheet aria-hidden="true" className="size-3.5 text-muted-foreground" />
                            Export CSV
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={exporting || !browseData}
                            onSelect={() => void exportCurrentTable("json")}
                          >
                            <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                            Export JSON
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                    {activeTab === "query" ? (
                      <>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button disabled={queryRunning} size="xs" type="button" variant="outline">
                              <Code2 aria-hidden="true" className="size-3.5" />
                              Queries
                              <ChevronDown aria-hidden="true" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {selectedObject && selectedObject.kind !== "index" ? (
                              <DropdownMenuItem
                                onSelect={() =>
                                  runPresetQuery(`SELECT *\nFROM ${quoteIdent(selectedObject.name)}\nLIMIT 50;`)
                                }
                              >
                                <Table2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                                {`Preview ${selectedObject.name}`}
                              </DropdownMenuItem>
                            ) : null}
                            <DropdownMenuItem
                              onSelect={() =>
                                runPresetQuery(
                                  "SELECT type, name, tbl_name\nFROM sqlite_master\nWHERE name NOT LIKE 'sqlite_%'\nORDER BY type, name;",
                                )
                              }
                            >
                              <Database aria-hidden="true" className="size-3.5 text-muted-foreground" />
                              List schema
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() =>
                                runPresetQuery(
                                  "SELECT name, tbl_name, sql\nFROM sqlite_master\nWHERE type = 'index' AND sql IS NOT NULL\nORDER BY tbl_name, name;",
                                )
                              }
                            >
                              <Layers aria-hidden="true" className="size-3.5 text-muted-foreground" />
                              List indexes
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => runPresetQuery("PRAGMA page_count;\nPRAGMA page_size;")}>
                              <Terminal aria-hidden="true" className="size-3.5 text-muted-foreground" />
                              Database stats
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                        {activeQuerySet ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button size="xs" type="button" variant="outline">
                                <Download aria-hidden="true" className="size-3.5" />
                                Export
                                <ChevronDown aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => exportQueryResult("csv")}>
                                <FileSpreadsheet aria-hidden="true" className="size-3.5 text-muted-foreground" />
                                Export CSV
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => exportQueryResult("json")}>
                                <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                                Export JSON
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                        <TooltipProvider>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                disabled={queryRunning || !sqlText.trim()}
                                onClick={() => void runCustomQuery()}
                                size="xs"
                                type="button"
                              >
                                {queryRunning ? (
                                  <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
                                ) : (
                                  <Play aria-hidden="true" className="size-3.5" />
                                )}
                                Run SQL
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Run SQL (Ctrl/⌘ + Enter)</TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </>
                    ) : null}
                    {activeTab === "er" && schema.tables.length > 0 ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button disabled={exporting} size="xs" type="button" variant="outline">
                            <Download aria-hidden="true" className="size-3.5" />
                            Export
                            <ChevronDown aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem disabled={exporting} onSelect={() => void exportErDiagram("svg")}>
                            <FileCode2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                            Download SVG (Vector)
                          </DropdownMenuItem>
                          <DropdownMenuItem disabled={exporting} onSelect={() => void exportErDiagram("png")}>
                            <FileImage aria-hidden="true" className="size-3.5 text-muted-foreground" />
                            Download PNG (2x)
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                  </div>
                }
                className="h-full max-md:[&>[data-slot=workspace-header]]:h-auto max-md:[&>[data-slot=workspace-header]]:flex-wrap max-md:[&>[data-slot=workspace-header]>div:first-child]:w-full max-md:[&>[data-slot=workspace-header]>div:first-child]:flex-none"
                purpose="result"
                title={
                  <TabsList className="h-[50px] gap-0 border-b-0 normal-case tracking-normal max-md:h-10">
                    <TabsTrigger
                      className="h-full gap-1.5 py-0 first:pl-0 group-data-[orientation=horizontal]/tabs:after:!bottom-0"
                      value="browse"
                    >
                      <Table2 aria-hidden="true" className="size-3.5" />
                      Browse Data
                    </TabsTrigger>
                    <TabsTrigger
                      className="h-full gap-1.5 py-0 group-data-[orientation=horizontal]/tabs:after:!bottom-0"
                      value="query"
                    >
                      <Terminal aria-hidden="true" className="size-3.5" />
                      SQL Query
                    </TabsTrigger>
                    <TabsTrigger
                      className="h-full gap-1.5 py-0 group-data-[orientation=horizontal]/tabs:after:!bottom-0"
                      value="er"
                    >
                      <Network aria-hidden="true" className="size-3.5" />
                      ER Diagram
                    </TabsTrigger>
                  </TabsList>
                }
              >
                {activeTab === "browse" ? (
                  <div className="flex min-h-0 flex-1 flex-col">
                    {!selectedObject || selectedObject.kind === "index" ? (
                      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
                        <Table2 aria-hidden="true" className="size-8 text-muted-foreground/60" />
                        <Muted>Select a table or view from the left sidebar to browse its rows.</Muted>
                      </div>
                    ) : (
                      <>
                        {/* Filter & Status Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-2 max-md:px-3">
                          <div className="flex min-w-0 flex-1 items-center gap-2 max-md:flex-wrap">
                            <Strong className="truncate font-mono text-xs">{selectedObject.name}</Strong>
                            <div className="relative max-w-xs flex-1 max-md:min-w-[160px] max-md:max-w-none">
                              <Input
                                aria-label={`Quick filter rows in ${selectedObject.name}`}
                                className={filterInput ? "h-7 pr-7 text-xs" : "h-7 text-xs"}
                                data-suffix={filterInput ? "true" : undefined}
                                leadingIcon={<Search className="size-3.5" />}
                                onChange={(event) => setFilterInput(event.currentTarget.value)}
                                placeholder="Quick filter across all columns…"
                                value={filterInput}
                              />
                              {filterInput ? (
                                <button
                                  aria-label="Clear quick filter"
                                  className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                                  onClick={() => setFilterInput("")}
                                  type="button"
                                >
                                  <X aria-hidden="true" className="size-3.5" />
                                </button>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            {sortColumn ? (
                              <Button
                                className="h-6 px-2 text-[11px]"
                                onClick={() => {
                                  setSortColumn(null);
                                  setPage(1);
                                }}
                                size="xs"
                                type="button"
                                variant="ghost"
                              >
                                Sorted by <span className="font-mono text-foreground">{sortColumn}</span> (
                                {sortDirection})
                                <X aria-hidden="true" className="size-3" />
                              </Button>
                            ) : null}
                            {browseData ? (
                              <span className="font-mono text-[11px] tabular-nums">{`${browseData.durationMs} ms`}</span>
                            ) : null}
                          </div>
                        </div>

                        {browseError ? (
                          <div
                            className="border-b border-destructive/30 bg-destructive-soft px-4 py-2 text-xs text-destructive"
                            role="alert"
                          >
                            {browseError}
                          </div>
                        ) : null}

                        {/* Data Table */}
                        <div
                          aria-label={`Rows from ${selectedObject.name}`}
                          className="min-h-0 flex-1 overflow-auto overscroll-contain max-md:min-h-[300px] [&_[data-slot=table-container]]:overflow-visible"
                          role="region"
                          tabIndex={0}
                        >
                          {browsing && !browseData ? (
                            <div className="flex h-40 items-center justify-center gap-2 text-xs text-muted-foreground">
                              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
                              Loading rows…
                            </div>
                          ) : browseData ? (
                            <Table className="min-w-full text-xs">
                              <TableHeader>
                                <TableRow>
                                  {browseData.columns.map((col) => {
                                    const isSorted = sortColumn === col;
                                    return (
                                      <TableHead className="sticky top-0 z-10 bg-card whitespace-nowrap" key={col}>
                                        <button
                                          className="inline-flex items-center gap-1 font-mono text-xs font-medium text-foreground hover:text-primary"
                                          onClick={() => handleSortColumn(col)}
                                          type="button"
                                        >
                                          <span>{col}</span>
                                          {isSorted ? (
                                            sortDirection === "asc" ? (
                                              <ArrowUp aria-hidden="true" className="size-3 text-primary" />
                                            ) : (
                                              <ArrowDown aria-hidden="true" className="size-3 text-primary" />
                                            )
                                          ) : (
                                            <ArrowUpDown aria-hidden="true" className="size-3 opacity-35" />
                                          )}
                                        </button>
                                      </TableHead>
                                    );
                                  })}
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {browseData.rows.length === 0 ? (
                                  <TableRow>
                                    <TableCell
                                      className="py-10 text-center text-muted-foreground"
                                      colSpan={Math.max(1, browseData.columns.length)}
                                    >
                                      {appliedFilter
                                        ? `No rows match "${appliedFilter}".`
                                        : "This table has no rows yet."}
                                    </TableCell>
                                  </TableRow>
                                ) : (
                                  browseData.rows.map((row, rowIndex) => (
                                    <TableRow key={rowIndex}>
                                      {row.map((cell, cellIndex) => (
                                        <TableCell
                                          className="max-w-xs cursor-pointer truncate font-mono text-xs hover:bg-muted/40"
                                          key={cellIndex}
                                          onClick={() => {
                                            if (cell !== null) void copyText(cell, "cell value");
                                          }}
                                        >
                                          {cell === null ? (
                                            <span className="italic text-muted-foreground">NULL</span>
                                          ) : (
                                            cell
                                          )}
                                        </TableCell>
                                      ))}
                                    </TableRow>
                                  ))
                                )}
                              </TableBody>
                            </Table>
                          ) : null}
                        </div>

                        {/* Pagination Footer */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-4 py-2 text-xs text-muted-foreground">
                          <span className="tabular-nums">
                            {browseData
                              ? browseData.filteredRows === 0
                                ? "0 rows"
                                : `Showing ${pageStart.toLocaleString()}–${pageEnd.toLocaleString()} of ${browseData.filteredRows.toLocaleString()} ${appliedFilter ? `matching (of ${browseData.totalRows.toLocaleString()})` : "rows"}`
                              : "Loading…"}
                          </span>

                          <div className="flex flex-wrap items-center gap-2">
                            <Select
                              aria-label="Rows per page"
                              className="w-auto"
                              disabled={browsing}
                              onChange={(event) => {
                                const nextSize = Number(event.currentTarget.value);
                                if (Number.isFinite(nextSize) && nextSize > 0) {
                                  setPageSize(nextSize);
                                  setPage(1);
                                }
                              }}
                              size="xs"
                              value={String(pageSize)}
                            >
                              {PAGE_SIZE_OPTIONS.map((option) => (
                                <option key={option} value={String(option)}>
                                  {`${option} / page`}
                                </option>
                              ))}
                            </Select>

                            <div className="flex items-center gap-1.5">
                              <Button
                                disabled={page <= 1 || browsing}
                                onClick={() => setPage((p) => Math.max(1, p - 1))}
                                size="xs"
                                type="button"
                                variant="outline"
                              >
                                <ChevronLeft aria-hidden="true" className="size-3.5" />
                                Prev
                              </Button>
                              <span className="px-2 font-mono text-[11px] tabular-nums">
                                {`Page ${page} / ${totalPages}`}
                              </span>
                              <Button
                                disabled={page >= totalPages || browsing}
                                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                                size="xs"
                                type="button"
                                variant="outline"
                              >
                                Next
                                <ChevronRight aria-hidden="true" className="size-3.5" />
                              </Button>
                            </div>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                ) : activeTab === "query" ? (
                  /* SQL Query Tab */
                  <div
                    className="flex min-h-0 flex-1 flex-col max-md:min-h-[480px]"
                    onKeyDownCapture={(event: KeyboardEvent<HTMLDivElement>) => {
                      if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
                      event.preventDefault();
                      event.stopPropagation();
                      void runCustomQuery();
                    }}
                  >
                    <ResizablePanelGroup className="min-h-0 flex-1 max-md:min-h-[480px]" orientation="vertical">
                      {/* Editor Pane */}
                      <ResizablePanel className="min-h-0 min-w-0 overflow-hidden" defaultSize="35%" minSize="18%">
                        <div className="h-full min-h-0 max-md:min-h-[160px]">
                          <CodeEditor
                            aria-label="SQL query editor"
                            className="h-full"
                            errorLine={queryOutcome?.error?.line ?? null}
                            ide
                            language="sql"
                            onChange={(next) => {
                              sqlTextRef.current = next;
                              setSqlText(next);
                            }}
                            runActions={{
                              find: (source) =>
                                splitStatements(source).map(({ start, end }) => ({ from: start, to: end })),
                              onRun: ({ from, to }) => {
                                const statementSql = sqlTextRef.current.slice(from, to).trim();
                                if (statementSql) void runCustomQuery(statementSql);
                              },
                              onRunAll: () => {
                                void runCustomQuery();
                              },
                              onExplain: ({ from, to }, mode) => {
                                const statementSql = sqlTextRef.current.slice(from, to).trim();
                                if (!statementSql) return;
                                const prefix = mode === "plan" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ";
                                void runCustomQuery(`${prefix}${statementSql}`);
                              },
                              labels: {
                                run: "Run statement",
                                runStatement: "Run statement",
                                runSelection: "Run selection",
                                runAll: "Run all",
                                explain: "Explain bytecode",
                                explainPlan: "Explain query plan",
                                cut: "Cut",
                                copy: "Copy",
                                paste: "Paste",
                                selectAll: "Select all",
                              },
                            }}
                            showLineNumbers
                            value={sqlText}
                          />
                        </div>
                      </ResizablePanel>

                      <ResizableHandle
                        aria-label="Resize SQL editor and query output"
                        className="z-20 !h-2 !w-full cursor-row-resize border-y border-border/70 bg-muted/25 transition-colors hover:bg-accent/50 [&>div]:!h-8 [&>div]:!w-[3px] [&>div]:!bg-muted-foreground/40"
                        withHandle
                      />

                      {/* Query Results Pane */}
                      <ResizablePanel className="min-h-0 min-w-0 overflow-hidden" defaultSize="65%" minSize="25%">
                        <div className="flex h-full min-h-0 flex-col max-md:min-h-[240px]">
                          <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-1.5 text-xs max-md:flex-wrap">
                            <div className="flex min-w-0 items-center gap-2">
                              {querySets.length > 1 ? (
                                <Tabs onValueChange={setResultSetTab} value={String(activeSetIndex)}>
                                  <TabsList className="h-6">
                                    {querySets.map((set, idx) => (
                                      <TabsTrigger className="h-6 px-2 py-0 text-xs" key={idx} value={String(idx)}>
                                        {`Result ${idx + 1} (${set.totalRows.toLocaleString()})`}
                                      </TabsTrigger>
                                    ))}
                                  </TabsList>
                                </Tabs>
                              ) : (
                                <Strong className="text-xs">Query Output</Strong>
                              )}
                            </div>
                            {queryOutcome ? (
                              <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                                <span>{`${queryOutcome.durationMs} ms`}</span>
                                {activeQuerySet ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{`${activeQuerySet.totalRows.toLocaleString()} ${activeQuerySet.totalRows === 1 ? "row" : "rows"}`}</span>
                                  </>
                                ) : null}
                                {queryOutcome.writes > 0 ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-success">{`${queryOutcome.writes.toLocaleString()} modified`}</span>
                                  </>
                                ) : null}
                              </div>
                            ) : null}
                          </div>

                          {queryError ? (
                            <div
                              className="border-b border-destructive/30 bg-destructive-soft px-3 py-2 font-mono text-xs text-destructive"
                              role="alert"
                            >
                              {queryError}
                            </div>
                          ) : null}

                          <div
                            aria-label="SQL query results"
                            className="min-h-0 flex-1 overflow-auto overscroll-contain [&_[data-slot=table-container]]:overflow-visible"
                            role="region"
                            tabIndex={0}
                          >
                            {!queryOutcome && !queryError ? (
                              <div className="flex h-full items-center justify-center p-6 text-center">
                                <Muted>Write a SQL query above and click Run SQL to see results here.</Muted>
                              </div>
                            ) : activeQuerySet ? (
                              <>
                                {activeQuerySet.truncated ? (
                                  <Muted className="block border-b border-border bg-muted/20 px-3 py-1.5 text-xs">
                                    Showing first {activeQuerySet.rows.length.toLocaleString()} of{" "}
                                    {activeQuerySet.totalRows.toLocaleString()} rows.
                                  </Muted>
                                ) : null}
                                <Table className="min-w-full text-xs">
                                  <TableHeader>
                                    <TableRow>
                                      {activeQuerySet.columns.map((col, idx) => (
                                        <TableHead
                                          className="sticky top-0 z-10 bg-card font-mono whitespace-nowrap"
                                          key={`${col}-${idx}`}
                                        >
                                          {col}
                                        </TableHead>
                                      ))}
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    {activeQuerySet.rows.length === 0 ? (
                                      <TableRow>
                                        <TableCell
                                          className="py-8 text-center text-muted-foreground"
                                          colSpan={Math.max(1, activeQuerySet.columns.length)}
                                        >
                                          Query returned 0 rows.
                                        </TableCell>
                                      </TableRow>
                                    ) : (
                                      activeQuerySet.rows.map((row, rIdx) => (
                                        <TableRow key={rIdx}>
                                          {row.map((cell, cIdx) => (
                                            <TableCell
                                              className="max-w-xs cursor-pointer truncate font-mono text-xs hover:bg-muted/40"
                                              key={cIdx}
                                              onClick={() => {
                                                if (cell !== null) void copyText(cell, "cell value");
                                              }}
                                            >
                                              {cell === null ? (
                                                <span className="italic text-muted-foreground">NULL</span>
                                              ) : (
                                                cell
                                              )}
                                            </TableCell>
                                          ))}
                                        </TableRow>
                                      ))
                                    )}
                                  </TableBody>
                                </Table>
                              </>
                            ) : queryOutcome && !queryOutcome.error ? (
                              <div className="p-4 text-xs text-muted-foreground">
                                {queryOutcome.writes > 0
                                  ? `Executed ${queryOutcome.statements} ${queryOutcome.statements === 1 ? "statement" : "statements"} in ${queryOutcome.durationMs} ms (${queryOutcome.writes.toLocaleString()} ${queryOutcome.writes === 1 ? "row" : "rows"} affected).`
                                  : `Executed ${queryOutcome.statements} ${queryOutcome.statements === 1 ? "statement" : "statements"} in ${queryOutcome.durationMs} ms with no result rows.`}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </ResizablePanel>
                    </ResizablePanelGroup>
                  </div>
                ) : (
                  /* ER Diagram Tab */
                  <div className="flex min-h-0 flex-1 flex-col max-md:min-h-[420px]">
                    <ErDiagramView exportRef={erExportRef} onOpenTable={openTableFromDiagram} schema={schema} />
                  </div>
                )}
              </WorkspaceSurface>
            </Tabs>
          </SplitStack>
        </>
      )}
    </div>
  );
}

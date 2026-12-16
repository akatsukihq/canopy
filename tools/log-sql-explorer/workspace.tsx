"use client";

import {
  AlertCircle,
  AlertTriangle,
  BarChart2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Code2,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  FileUp,
  Filter,
  Info,
  Layers,
  ListFilter,
  LoaderCircle,
  Play,
  Plus,
  Regex,
  Search,
  Table2,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { type DragEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CodeEditor } from "@/components/content/CodeEditor";
import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { downloadResultContent } from "@/components/ResultView";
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
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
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
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui/index.tsx";
import {
  buildErrorHistogram,
  filterLogRows,
  formatBytes,
  formatTimestampCompact,
  groupErrorRows,
  quoteIdent,
  rowsToCsv,
  rowsToJson,
  splitStatements,
} from "./analytics";
import { getStarterDataset, STARTER_DATASETS } from "./datasets";
import { parseLogFile } from "./parser";
import { LogSqlClient } from "./sqlClient";
import {
  LOG_EXPLORER_LIMITS,
  LOG_LEVELS,
  LOG_PAGE_SIZE_OPTIONS,
  type ErrorGroup,
  type HistogramBucket,
  type LogLevel,
  type NormalizedLogRow,
  type ParsedFileDataset,
  type QueryOutcome,
  type SqlPresetQuery,
  type TimeWindowFilter,
} from "./types";

type StudioTab = "explorer" | "groups" | "sql";

function parseStarterDatasets(datasetId: string): {
  datasets: ParsedFileDataset[];
  defaultSql: string;
  presetQueries: readonly SqlPresetQuery[];
} {
  const starter = getStarterDataset(datasetId);
  const used = new Set<string>();
  const datasets: ParsedFileDataset[] = [];
  starter.files.forEach((f, idx) => {
    const parsed = parseLogFile({
      id: `starter_${starter.id}_${idx + 1}`,
      fileName: f.name,
      content: f.content,
      existingTableNames: used,
    });
    used.add(parsed.tableName);
    datasets.push(parsed);
  });
  return {
    datasets,
    defaultSql: starter.defaultSql,
    presetQueries: starter.presetQueries,
  };
}

function levelBadgeClasses(level: LogLevel): string {
  switch (level) {
    case "ERROR":
      return "border-destructive/35 bg-destructive-soft text-destructive";
    case "WARN":
      return "border-warning/35 bg-warning-soft text-warning";
    case "INFO":
      return "border-primary/30 bg-accent text-primary";
    case "DEBUG":
      return "border-border bg-muted text-muted-foreground";
  }
}

function levelChipClasses(level: LogLevel, active: boolean): string {
  if (!active) {
    return "border-border bg-card text-muted-foreground opacity-65 hover:opacity-100 hover:bg-muted/50";
  }
  switch (level) {
    case "ERROR":
      return "border-destructive/45 bg-destructive-soft text-destructive";
    case "WARN":
      return "border-warning/45 bg-warning-soft text-warning";
    case "INFO":
      return "border-primary/40 bg-accent text-primary";
    case "DEBUG":
      return "border-border bg-muted text-foreground";
  }
}

function statusCodeClasses(status: number): string {
  if (status >= 500) return "text-destructive font-semibold";
  if (status >= 400) return "text-warning font-semibold";
  if (status >= 200 && status < 300) return "text-success";
  return "text-muted-foreground";
}

function formatSqlFallbackQueries(datasets: readonly ParsedFileDataset[]): SqlPresetQuery[] {
  if (datasets.length === 0) return [];
  const queries: SqlPresetQuery[] = [];
  const first = datasets[0];
  queries.push({
    id: `preview-${first.tableName}`,
    label: `Preview ${first.tableName}`,
    description: `Inspect the first 50 rows from ${first.fileName}.`,
    sql: `SELECT *\nFROM ${quoteIdent(first.tableName)}\nLIMIT 50;`,
  });
  if (first.columns.some((c) => c.name === "level")) {
    queries.push({
      id: `level-counts-${first.tableName}`,
      label: `Event counts by level (${first.tableName})`,
      description: "Count rows grouped by severity level.",
      sql: `SELECT level, COUNT(*) AS events\nFROM ${quoteIdent(first.tableName)}\nGROUP BY level\nORDER BY events DESC;`,
    });
  }
  if (datasets.length >= 2) {
    const second = datasets[1];
    queries.push({
      id: `row-counts-all`,
      label: "Row counts across loaded tables",
      description: "Compare row counts for all loaded files.",
      sql:
        datasets
          .map((d) => `SELECT '${d.tableName}' AS table_name, COUNT(*) AS row_count FROM ${quoteIdent(d.tableName)}`)
          .join("\nUNION ALL\n") + ";",
    });
    // Suggest a join if both share a non-meta column like user_id, customer_id, ip, order_id
    const secondCols = new Set(second.columns.map((c) => c.name));
    const sharedKey = first.columns
      .map((c) => c.name)
      .find(
        (name) =>
          !name.startsWith("_") &&
          name !== "timestamp" &&
          name !== "level" &&
          name !== "message" &&
          secondCols.has(name),
      );
    if (sharedKey) {
      queries.unshift({
        id: `auto-join-${first.tableName}-${second.tableName}`,
        label: `Join ${first.tableName} + ${second.tableName} on ${sharedKey}`,
        description: `Cross-file JOIN matching ${sharedKey}.`,
        sql: [
          `SELECT a.*, b.*`,
          `FROM ${quoteIdent(first.tableName)} a`,
          `JOIN ${quoteIdent(second.tableName)} b ON b.${quoteIdent(sharedKey)} = a.${quoteIdent(sharedKey)}`,
          `LIMIT 50;`,
        ].join("\n"),
      });
    }
  }
  return queries;
}

export default function LogSqlExplorerWorkspace(props: WorkspaceProps) {
  const { input, onDirtyChange, onInputChange, onToolbarActionsChange } = props;

  const clientRef = useRef<LogSqlClient | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const fileIdCounterRef = useRef(1);
  const handledExternalFilesRef = useRef<readonly File[] | null>(null);
  const handledExternalTextRef = useRef<string>("");
  const sqlTextRef = useRef("");
  const toolbarHandlersRef = useRef<{ clearAll: () => void }>({ clearAll: () => {} });

  // Start empty by default; users can upload/drop/paste logs or pick a sample dataset in 1 click
  const [activeDatasetId, setActiveDatasetId] = useState<string>("empty");
  const [datasets, setDatasets] = useState<ParsedFileDataset[]>([]);
  const [presetQueries, setPresetQueries] = useState<readonly SqlPresetQuery[]>([]);
  const [selectedFileSchemaId, setSelectedFileSchemaId] = useState<string | null>(null);
  const [showTimeline, setShowTimeline] = useState(true);
  const [dragActive, setDragActive] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteFileName, setPasteFileName] = useState("pasted-logs.log");

  // Active Main Tab
  const [activeTab, setActiveTab] = useState<StudioTab>("explorer");

  // Log Explorer filter & pagination state
  const [activeLevels, setActiveLevels] = useState<LogLevel[]>([...LOG_LEVELS]);
  const [fileFilterId, setFileFilterId] = useState<string>("all");
  const [searchInput, setSearchInput] = useState("");
  const [useRegex, setUseRegex] = useState(true);
  const [timeWindow, setTimeWindow] = useState<TimeWindowFilter | null>(null);
  const [fingerprintFilter, setFingerprintFilter] = useState<string | null>(null);
  const [hoveredBucket, setHoveredBucket] = useState<HistogramBucket | null>(null);
  const [logPage, setLogPage] = useState(1);
  const [logPageSize, setLogPageSize] = useState<number>(LOG_EXPLORER_LIMITS.defaultPageSize);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);

  // Error Groups state
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(() => new Set());
  const [groupSort, setGroupSort] = useState<"count" | "recent">("count");

  // SQL Query state
  const [sqlText, setSqlText] = useState<string>("");
  sqlTextRef.current = sqlText;
  const [sqlSyncing, setSqlSyncing] = useState(false);
  const [sqlSyncedKey, setSqlSyncedKey] = useState("");
  const [sqlRunning, setSqlRunning] = useState(false);
  const [queryOutcome, setQueryOutcome] = useState<QueryOutcome | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [resultSetTab, setResultSetTab] = useState("0");
  const [sqlPage, setSqlPage] = useState(1);
  const [sqlPageSize, setSqlPageSize] = useState<number>(LOG_EXPLORER_LIMITS.defaultPageSize);

  const getClient = useCallback((): LogSqlClient => {
    if (!clientRef.current) {
      clientRef.current = new LogSqlClient();
    }
    return clientRef.current;
  }, []);

  useEffect(() => {
    return () => {
      clientRef.current?.dispose();
      clientRef.current = null;
    };
  }, []);

  // Combined rows sorted chronologically when timestamps exist
  const allRows = useMemo<NormalizedLogRow[]>(() => {
    const merged: NormalizedLogRow[] = [];
    for (const ds of datasets) {
      for (const row of ds.rows) merged.push(row);
    }
    merged.sort((a, b) => {
      if (a.timestampMs !== null && b.timestampMs !== null) {
        return a.timestampMs - b.timestampMs;
      }
      if (a.timestampMs !== null) return -1;
      if (b.timestampMs !== null) return 1;
      return a.lineNumber - b.lineNumber;
    });
    return merged;
  }, [datasets]);

  // Per-level counts (respecting file filter so level counts reflect visible file scope)
  const levelCounts = useMemo(() => {
    const counts: Record<LogLevel, number> = { ERROR: 0, WARN: 0, INFO: 0, DEBUG: 0 };
    for (const row of allRows) {
      if (fileFilterId !== "all" && row.fileId !== fileFilterId) continue;
      counts[row.level]++;
    }
    return counts;
  }, [allRows, fileFilterId]);

  // Rows filtered WITHOUT timeWindow so the histogram always renders full context for clicking other buckets
  const histogramSource = useMemo(() => {
    return filterLogRows(allRows, {
      levels: activeLevels,
      fileId: fileFilterId,
      search: searchInput,
      useRegex,
      timeWindow: null,
      fingerprint: fingerprintFilter,
    });
  }, [allRows, activeLevels, fileFilterId, searchInput, useRegex, fingerprintFilter]);

  const histogramBuckets = useMemo(
    () => buildErrorHistogram(histogramSource.rows, LOG_EXPLORER_LIMITS.defaultHistogramBuckets),
    [histogramSource.rows],
  );

  // Final filtered rows for the Log Explorer table
  const filteredResult = useMemo(() => {
    if (!timeWindow) return histogramSource;
    return filterLogRows(histogramSource.rows, {
      levels: activeLevels,
      fileId: fileFilterId,
      search: "",
      useRegex: false,
      timeWindow,
      fingerprint: null,
    });
  }, [histogramSource, timeWindow, activeLevels, fileFilterId]);

  const filteredRows = filteredResult.rows;
  const regexError = histogramSource.regexError;

  // Reset pagination when filters change
  useEffect(() => {
    setLogPage(1);
  }, [activeLevels, fileFilterId, searchInput, useRegex, timeWindow, fingerprintFilter, logPageSize]);

  // Error Groups (clustered across currently file-scoped rows)
  const errorGroups = useMemo<ErrorGroup[]>(() => {
    const scoped = fileFilterId === "all" ? allRows : allRows.filter((r) => r.fileId === fileFilterId);
    const groups = groupErrorRows(scoped);
    if (groupSort === "recent") {
      return [...groups].sort((a, b) => (b.lastSeenMs ?? 0) - (a.lastSeenMs ?? 0));
    }
    return groups;
  }, [allRows, fileFilterId, groupSort]);

  const selectedRow = useMemo(
    () =>
      selectedRowId
        ? (filteredRows.find((r) => r.id === selectedRowId) ?? allRows.find((r) => r.id === selectedRowId) ?? null)
        : null,
    [selectedRowId, filteredRows, allRows],
  );

  // Keep selectedFileSchemaId valid when datasets change
  useEffect(() => {
    if (datasets.length === 0) {
      setSelectedFileSchemaId(null);
      return;
    }
    if (!datasets.some((d) => d.id === selectedFileSchemaId)) {
      setSelectedFileSchemaId(datasets[0].id);
    }
  }, [datasets, selectedFileSchemaId]);

  // Sync datasets into the SQL worker whenever datasets change
  const datasetSignature = useMemo(
    () => datasets.map((d) => `${d.id}:${d.tableName}:${d.rowCount}`).join("|"),
    [datasets],
  );

  const runSqlQuery = useCallback(
    async (overrideSql?: string) => {
      const query = (overrideSql ?? sqlTextRef.current).trim();
      if (!query || datasets.length === 0) return;
      setSqlRunning(true);
      setQueryError(null);
      try {
        const outcome = await getClient().runQuery(query);
        setQueryOutcome(outcome);
        setResultSetTab("0");
        setSqlPage(1);
        if (outcome.error) {
          setQueryError(`Line ${outcome.error.line}: ${outcome.error.message}`);
        }
      } catch (caught) {
        const msg = caught instanceof Error ? caught.message : "SQL query execution failed.";
        setQueryError(msg);
        toast.error(msg);
      } finally {
        setSqlRunning(false);
      }
    },
    [datasets.length, getClient],
  );

  useEffect(() => {
    if (datasets.length === 0) {
      clientRef.current?.dispose();
      clientRef.current = null;
      setSqlSyncedKey("");
      setSqlSyncing(false);
      setQueryOutcome(null);
      setQueryError(null);
      return;
    }
    let cancelled = false;
    setSqlSyncing(true);
    setQueryError(null);
    void getClient()
      .syncDatasets(datasets)
      .then(() => {
        if (cancelled) return;
        setSqlSyncedKey(datasetSignature);
        // Auto-run current SQL when synced so switching to SQL Query shows live results immediately
        const currentSql = sqlTextRef.current.trim();
        if (currentSql) {
          return getClient()
            .runQuery(currentSql)
            .then((outcome) => {
              if (cancelled) return;
              setQueryOutcome(outcome);
              setResultSetTab("0");
              setSqlPage(1);
              if (outcome.error) {
                setQueryError(`Line ${outcome.error.line}: ${outcome.error.message}`);
              }
            });
        }
      })
      .catch((caught) => {
        if (cancelled) return;
        const msg = caught instanceof Error ? caught.message : "Failed to prepare SQL tables.";
        setQueryError(msg);
      })
      .finally(() => {
        if (!cancelled) setSqlSyncing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [datasets, datasetSignature, getClient]);

  // Report dirty state when user has custom logs loaded
  useEffect(() => {
    onDirtyChange?.(activeDatasetId === "custom" && datasets.length > 0);
  }, [activeDatasetId, datasets.length, onDirtyChange]);

  // Clear all loaded datasets, filters, inspector, and SQL worker state
  const handleClearAll = useCallback(() => {
    const hadFiles = datasets.length > 0;
    clientRef.current?.dispose();
    clientRef.current = null;
    handledExternalFilesRef.current = null;
    handledExternalTextRef.current = "";
    setActiveDatasetId("empty");
    setDatasets([]);
    setPresetQueries([]);
    setSelectedFileSchemaId(null);
    setFileFilterId("all");
    setActiveLevels([...LOG_LEVELS]);
    setSearchInput("");
    setTimeWindow(null);
    setFingerprintFilter(null);
    setHoveredBucket(null);
    setSelectedRowId(null);
    setLogPage(1);
    setExpandedGroupIds(new Set());
    sqlTextRef.current = "";
    setSqlText("");
    setSqlSyncedKey("");
    setSqlSyncing(false);
    setQueryOutcome(null);
    setQueryError(null);
    setResultSetTab("0");
    setSqlPage(1);
    setShowPasteBox(false);
    setPasteText("");
    if (input.files.length > 0 || input.text.length > 0) {
      onInputChange({ files: [], text: "" });
    }
    if (hadFiles) {
      toast.success("Cleared all files — drop or add logs to inspect");
    }
  }, [datasets.length, input.files.length, input.text.length, onInputChange]);

  // Switch between built-in starter datasets
  const handleSelectStarter = useCallback((datasetId: string) => {
    const next = parseStarterDatasets(datasetId);
    setActiveDatasetId(datasetId);
    setDatasets(next.datasets);
    setPresetQueries(next.presetQueries);
    setSelectedFileSchemaId(next.datasets[0]?.id ?? null);
    setFileFilterId("all");
    setActiveLevels([...LOG_LEVELS]);
    setSearchInput("");
    setTimeWindow(null);
    setFingerprintFilter(null);
    setSelectedRowId(null);
    setLogPage(1);
    setExpandedGroupIds(new Set());
    setShowPasteBox(false);
    sqlTextRef.current = next.defaultSql;
    setSqlText(next.defaultSql);
    setQueryOutcome(null);
    setQueryError(null);
    toast.success(`Loaded ${getStarterDataset(datasetId).label}`);
  }, []);

  // Ingest one or more dropped/selected files
  const ingestFiles = useCallback(
    async (incomingFiles: FileList | readonly File[], replaceExisting = false) => {
      const list = Array.from(incomingFiles);
      if (list.length === 0) return;

      const replacingStarter = activeDatasetId !== "custom" && activeDatasetId !== "empty" && datasets.length > 0;
      const shouldReplace = replaceExisting || replacingStarter;
      const baseDatasets = shouldReplace ? [] : datasets;
      const remainingSlots = LOG_EXPLORER_LIMITS.maxFiles - baseDatasets.length;
      if (remainingSlots <= 0) {
        toast.error(`You can load up to ${LOG_EXPLORER_LIMITS.maxFiles} files at once. Remove a file first.`);
        return;
      }

      const toLoad = list.slice(0, remainingSlots);
      setIngesting(true);

      try {
        const usedNames = new Set(baseDatasets.map((d) => d.tableName));
        const parsedBatch: ParsedFileDataset[] = [];

        for (const file of toLoad) {
          if (file.size === 0) {
            toast.error(`Skipped empty file: ${file.name}`);
            continue;
          }
          if (file.size > LOG_EXPLORER_LIMITS.maxFileBytes) {
            toast.error(`Skipped ${file.name}: exceeds 50 MiB browser limit.`);
            continue;
          }
          const content = await file.text();
          const id = `upload_${fileIdCounterRef.current++}`;
          const parsed = parseLogFile({
            id,
            fileName: file.name,
            content,
            sizeBytes: file.size,
            existingTableNames: usedNames,
          });
          usedNames.add(parsed.tableName);
          parsedBatch.push(parsed);
        }

        if (parsedBatch.length === 0) return;

        const nextDatasets = [...baseDatasets, ...parsedBatch];
        setActiveDatasetId("custom");
        setDatasets(nextDatasets);
        const generatedPresets = formatSqlFallbackQueries(nextDatasets);
        setPresetQueries(generatedPresets);
        setSelectedFileSchemaId(parsedBatch[0].id);
        setTimeWindow(null);
        setFingerprintFilter(null);
        setSelectedRowId(null);
        setShowPasteBox(false);

        if (shouldReplace || activeDatasetId !== "custom") {
          setFileFilterId("all");
          setActiveLevels([...LOG_LEVELS]);
          setSearchInput("");
          setExpandedGroupIds(new Set());
          const nextSql = generatedPresets[0]?.sql ?? `SELECT * FROM ${quoteIdent(parsedBatch[0].tableName)} LIMIT 50;`;
          sqlTextRef.current = nextSql;
          setSqlText(nextSql);
        }

        const totalRowsAdded = parsedBatch.reduce((sum, d) => sum + d.rowCount, 0);
        const targetLabel = parsedBatch.length === 1 ? parsedBatch[0].fileName : `${parsedBatch.length} files`;
        toast.success(
          replacingStarter
            ? `Loaded ${targetLabel} (${totalRowsAdded.toLocaleString()} rows · replaced sample dataset)`
            : `Loaded ${targetLabel} (${totalRowsAdded.toLocaleString()} rows)`,
        );
      } catch (caught) {
        toast.error(caught instanceof Error ? caught.message : "Could not read selected files.");
      } finally {
        setIngesting(false);
      }
    },
    [datasets, activeDatasetId],
  );

  // Ingest pasted log/CSV content from the empty state
  const handleLoadPastedLogs = useCallback(() => {
    const trimmed = pasteText.trim();
    if (!trimmed) return;
    const rawName = pasteFileName.trim() || "pasted-logs.log";
    const id = `paste_${fileIdCounterRef.current++}`;
    const parsed = parseLogFile({
      id,
      fileName: rawName,
      content: trimmed,
      sizeBytes: new TextEncoder().encode(trimmed).byteLength,
      existingTableNames: new Set<string>(),
    });
    const nextDatasets = [parsed];
    const generatedPresets = formatSqlFallbackQueries(nextDatasets);
    setActiveDatasetId("custom");
    setDatasets(nextDatasets);
    setPresetQueries(generatedPresets);
    setSelectedFileSchemaId(parsed.id);
    setFileFilterId("all");
    setActiveLevels([...LOG_LEVELS]);
    setSearchInput("");
    setTimeWindow(null);
    setFingerprintFilter(null);
    setSelectedRowId(null);
    setLogPage(1);
    setExpandedGroupIds(new Set());
    const nextSql = generatedPresets[0]?.sql ?? `SELECT * FROM ${quoteIdent(parsed.tableName)} LIMIT 50;`;
    sqlTextRef.current = nextSql;
    setSqlText(nextSql);
    setShowPasteBox(false);
    setPasteText("");
    toast.success(`Loaded ${parsed.fileName} (${parsed.rowCount.toLocaleString()} rows)`);
  }, [pasteFileName, pasteText]);

  // Sync files or text handed in via parent workbench input (e.g. saved snapshots or shared links)
  useEffect(() => {
    if (input.files.length > 0 && input.files !== handledExternalFilesRef.current) {
      handledExternalFilesRef.current = input.files;
      void ingestFiles(input.files, true);
      return;
    }
    const trimmed = input.text.trim();
    if (input.files.length === 0 && trimmed.length > 0 && input.text !== handledExternalTextRef.current) {
      handledExternalTextRef.current = input.text;
      const id = `input_${fileIdCounterRef.current++}`;
      const parsed = parseLogFile({
        id,
        fileName: "input-logs.log",
        content: trimmed,
        sizeBytes: new TextEncoder().encode(trimmed).byteLength,
        existingTableNames: new Set<string>(),
      });
      const nextDatasets = [parsed];
      const generatedPresets = formatSqlFallbackQueries(nextDatasets);
      setActiveDatasetId("custom");
      setDatasets(nextDatasets);
      setPresetQueries(generatedPresets);
      setSelectedFileSchemaId(parsed.id);
      setFileFilterId("all");
      setActiveLevels([...LOG_LEVELS]);
      setSearchInput("");
      setTimeWindow(null);
      setFingerprintFilter(null);
      setSelectedRowId(null);
      setLogPage(1);
      setExpandedGroupIds(new Set());
      const nextSql = generatedPresets[0]?.sql ?? `SELECT * FROM ${quoteIdent(parsed.tableName)} LIMIT 50;`;
      sqlTextRef.current = nextSql;
      setSqlText(nextSql);
      setShowPasteBox(false);
    }
  }, [input.files, input.text, ingestFiles]);

  const handleRemoveFile = useCallback(
    (fileId: string) => {
      const next = datasets.filter((d) => d.id !== fileId);
      setDatasets(next);
      if (fileFilterId === fileId) setFileFilterId("all");
      if (selectedRow?.fileId === fileId) setSelectedRowId(null);
      if (next.length > 0) {
        const nextPresets = formatSqlFallbackQueries(next);
        setPresetQueries(nextPresets);
        setActiveDatasetId("custom");
      } else {
        setPresetQueries([]);
        setQueryOutcome(null);
        setQueryError(null);
        sqlTextRef.current = "";
        setSqlText("");
        setActiveDatasetId("empty");
      }
    },
    [datasets, fileFilterId, selectedRow],
  );

  const toggleLevel = useCallback((level: LogLevel) => {
    setActiveLevels((prev) => {
      if (prev.includes(level)) {
        // Keep at least one level enabled or re-enable all if user toggles off the last one
        const next = prev.filter((l) => l !== level);
        return next.length === 0 ? [...LOG_LEVELS] : next;
      }
      return [...prev, level];
    });
  }, []);

  const handleBucketClick = useCallback((bucket: HistogramBucket) => {
    setTimeWindow((prev) => {
      if (prev && prev.startMs === bucket.startMs && prev.endMs === bucket.endMs) {
        return null;
      }
      const endLabel = formatTimestampCompact(new Date(bucket.endMs).toISOString()).slice(-12);
      return {
        startMs: bucket.startMs,
        endMs: bucket.endMs,
        label: `${bucket.label} – ${endLabel}`,
      };
    });
  }, []);

  const handleFilterGroupInExplorer = useCallback((group: ErrorGroup) => {
    setActiveLevels([group.level]);
    setFingerprintFilter(group.fingerprint);
    setTimeWindow(null);
    setSearchInput("");
    setSelectedRowId(group.sampleRow.id);
    setActiveTab("explorer");
  }, []);

  const copyText = useCallback(async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`Copied ${label}`);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }, []);

  // Exports
  const exportFilteredLogs = useCallback(
    (format: "csv" | "json") => {
      if (filteredRows.length === 0) return;
      const columns = ["timestamp", "level", "service", "status", "latency_ms", "message", "file", "line"];
      const rows = filteredRows.map((r) => [
        r.timestamp,
        r.level,
        r.service,
        r.status !== null ? String(r.status) : null,
        r.latency_ms !== null ? String(r.latency_ms) : null,
        r.message,
        r.fileName,
        String(r.lineNumber),
      ]);
      if (format === "csv") {
        downloadResultContent(rowsToCsv(columns, rows), "text/csv;charset=utf-8", "filtered-logs.csv");
      } else {
        downloadResultContent(
          JSON.stringify(
            filteredRows.map((r) => ({
              timestamp: r.timestamp,
              level: r.level,
              service: r.service,
              status: r.status,
              latency_ms: r.latency_ms,
              message: r.message,
              stack: r.stack,
              file: r.fileName,
              fields: r.fields,
            })),
            null,
            2,
          ) + "\n",
          "application/json;charset=utf-8",
          "filtered-logs.json",
        );
      }
      toast.success(`Exported ${filteredRows.length.toLocaleString()} log events as ${format.toUpperCase()}`);
    },
    [filteredRows],
  );

  const exportErrorGroups = useCallback(
    (format: "csv" | "json") => {
      if (errorGroups.length === 0) return;
      const columns = ["level", "count", "share_pct", "services", "files", "first_seen", "last_seen", "fingerprint"];
      const rows = errorGroups.map((g) => [
        g.level,
        String(g.count),
        String(g.sharePct),
        g.services.join("; "),
        g.files.join("; "),
        g.firstSeen,
        g.lastSeen,
        g.fingerprint,
      ]);
      if (format === "csv") {
        downloadResultContent(rowsToCsv(columns, rows), "text/csv;charset=utf-8", "error-groups.csv");
      } else {
        downloadResultContent(rowsToJson(columns, rows), "application/json;charset=utf-8", "error-groups.json");
      }
      toast.success(`Exported ${errorGroups.length} error groups as ${format.toUpperCase()}`);
    },
    [errorGroups],
  );

  const querySets = queryOutcome?.sets ?? [];
  const activeSetIndex = Math.min(Number(resultSetTab) || 0, Math.max(querySets.length - 1, 0));
  const activeQuerySet = querySets[activeSetIndex] ?? null;

  const exportSqlResults = useCallback(
    (format: "csv" | "json") => {
      if (!activeQuerySet) return;
      const base = `sql-result-${activeSetIndex + 1}`;
      if (format === "csv") {
        downloadResultContent(
          rowsToCsv(activeQuerySet.columns, activeQuerySet.rows),
          "text/csv;charset=utf-8",
          `${base}.csv`,
        );
      } else {
        downloadResultContent(
          rowsToJson(activeQuerySet.columns, activeQuerySet.rows),
          "application/json;charset=utf-8",
          `${base}.json`,
        );
      }
      toast.success(`Exported ${activeQuerySet.rows.length.toLocaleString()} rows as ${format.toUpperCase()}`);
    },
    [activeQuerySet, activeSetIndex],
  );

  // Register top workbench toolbar controls
  const totalErrors = useMemo(() => datasets.reduce((sum, d) => sum + d.errorCount, 0), [datasets]);
  const totalRows = useMemo(() => datasets.reduce((sum, d) => sum + d.rowCount, 0), [datasets]);
  const filteredErrorCount = useMemo(
    () => filteredRows.reduce((sum, r) => sum + (r.level === "ERROR" ? 1 : 0), 0),
    [filteredRows],
  );

  toolbarHandlersRef.current = { clearAll: handleClearAll };

  useEffect(() => {
    const isFiltered = filteredRows.length !== totalRows;
    const displayedErrors = isFiltered ? filteredErrorCount : totalErrors;
    const fileLabel = `${datasets.length} ${datasets.length === 1 ? "file" : "files"}`;
    const rowLabel = isFiltered
      ? `${filteredRows.length.toLocaleString()} / ${totalRows.toLocaleString()} rows`
      : `${totalRows.toLocaleString()} rows`;
    const errorLabel = `${displayedErrors.toLocaleString()} ${displayedErrors === 1 ? "error" : "errors"}`;
    const statusText = datasets.length > 0 ? `${fileLabel} · ${rowLabel} · ${errorLabel}` : "No files loaded";

    onToolbarActionsChange?.({
      primaryActionInWorkspace: true,
      onReset: () => toolbarHandlersRef.current.clearAll(),
      status: statusText,
      statusMeta:
        datasets.length > 0 ? (
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
            <span>{fileLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{rowLabel}</span>
            <span aria-hidden="true">·</span>
            <span className={displayedErrors > 0 ? "font-semibold text-destructive" : undefined}>{errorLabel}</span>
          </span>
        ) : (
          "No files loaded"
        ),
      before: (
        <div className="flex items-center gap-1.5 max-md:flex-wrap">
          <Select
            onValueChange={(val) => {
              if (val && val !== "custom" && val !== "empty") handleSelectStarter(val);
            }}
            value={activeDatasetId === "empty" ? "" : activeDatasetId}
          >
            <SelectTrigger
              aria-label="Load sample dataset"
              className="w-auto min-w-[210px] max-w-[280px] max-md:min-w-0 max-md:max-w-full"
              size="xs"
            >
              <SelectValue placeholder="Load sample dataset…" />
            </SelectTrigger>
            <SelectContent>
              {STARTER_DATASETS.map((ds) => (
                <SelectItem key={ds.id} value={ds.id}>
                  {ds.label}
                </SelectItem>
              ))}
              {activeDatasetId === "custom" ? (
                <SelectItem value="custom">Custom Uploaded Files ({datasets.length})</SelectItem>
              ) : null}
            </SelectContent>
          </Select>

          <Button
            disabled={ingesting}
            onClick={() => fileInputRef.current?.click()}
            size="xs"
            type="button"
            variant="outline"
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add files
          </Button>
        </div>
      ),
    });
    return () => onToolbarActionsChange?.(null);
  }, [
    activeDatasetId,
    datasets.length,
    filteredErrorCount,
    filteredRows.length,
    handleSelectStarter,
    ingesting,
    onToolbarActionsChange,
    totalErrors,
    totalRows,
  ]);

  // Global drag-and-drop handlers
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
    if (event.dataTransfer.files.length > 0) {
      void ingestFiles(event.dataTransfer.files, false);
    }
  }

  // Paginated Log Table slice
  const logTotalPages = Math.max(1, Math.ceil(filteredRows.length / logPageSize));
  const safeLogPage = Math.min(logPage, logTotalPages);
  const logStartIdx = (safeLogPage - 1) * logPageSize;
  const pagedLogRows = filteredRows.slice(logStartIdx, logStartIdx + logPageSize);

  // Paginated SQL Output slice
  const sqlRows = activeQuerySet?.rows ?? [];
  const sqlTotalPages = Math.max(1, Math.ceil(sqlRows.length / sqlPageSize));
  const safeSqlPage = Math.min(sqlPage, sqlTotalPages);
  const sqlStartIdx = (safeSqlPage - 1) * sqlPageSize;
  const pagedSqlRows = sqlRows.slice(sqlStartIdx, sqlStartIdx + sqlPageSize);

  // Histogram bar scaling
  const maxBucketTotal = useMemo(() => Math.max(1, ...histogramBuckets.map((b) => b.total)), [histogramBuckets]);

  const selectedFileSchema = datasets.find((d) => d.id === selectedFileSchemaId) ?? datasets[0] ?? null;

  const mainPanel = (
    <Tabs
      className="flex h-full min-h-0 flex-1 flex-col"
      onValueChange={(val) => setActiveTab(val as StudioTab)}
      value={activeTab}
    >
      <WorkspaceSurface
        actions={
          <div className="flex items-center gap-1.5 max-md:flex-wrap">
            {activeTab === "explorer" ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button disabled={filteredRows.length === 0} size="xs" type="button" variant="outline">
                    <Download aria-hidden="true" className="size-3.5" />
                    Export
                    <ChevronDown aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem disabled={filteredRows.length === 0} onSelect={() => exportFilteredLogs("csv")}>
                    <FileSpreadsheet aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    Export filtered CSV
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={filteredRows.length === 0} onSelect={() => exportFilteredLogs("json")}>
                    <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    Export filtered JSON
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}

            {activeTab === "groups" ? (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button aria-label="How error groups are normalized" size="icon-xs" type="button" variant="ghost">
                      <Info aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    Normalized by stripping UUIDs, timestamps, IP addresses, request IDs, and numbers.
                  </TooltipContent>
                </Tooltip>

                <Select onValueChange={(v) => setGroupSort(v as "count" | "recent")} value={groupSort}>
                  <SelectTrigger aria-label="Sort error groups" className="w-auto min-w-[132px]" size="xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="count">Most frequent</SelectItem>
                    <SelectItem value="recent">Most recent</SelectItem>
                  </SelectContent>
                </Select>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button disabled={errorGroups.length === 0} size="xs" type="button" variant="outline">
                      <Download aria-hidden="true" className="size-3.5" />
                      Export
                      <ChevronDown aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem disabled={errorGroups.length === 0} onSelect={() => exportErrorGroups("csv")}>
                      <FileSpreadsheet aria-hidden="true" className="size-3.5 text-muted-foreground" />
                      Export groups CSV
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={errorGroups.length === 0} onSelect={() => exportErrorGroups("json")}>
                      <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                      Export groups JSON
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : null}

            {activeTab === "sql" ? (
              <>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button disabled={datasets.length === 0 || sqlRunning} size="xs" type="button" variant="outline">
                      <Code2 aria-hidden="true" className="size-3.5" />
                      Queries
                      <ChevronDown aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="max-w-xs">
                    {presetQueries.map((preset) => (
                      <DropdownMenuItem
                        key={preset.id}
                        onSelect={() => {
                          sqlTextRef.current = preset.sql;
                          setSqlText(preset.sql);
                          void runSqlQuery(preset.sql);
                        }}
                      >
                        <Table2 aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate">{preset.label}</span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuItem
                      onSelect={() => {
                        const schemaSql =
                          "SELECT name AS table_name, sql\nFROM sqlite_master\nWHERE type = 'table' AND name NOT LIKE 'sqlite_%'\nORDER BY name;";
                        sqlTextRef.current = schemaSql;
                        setSqlText(schemaSql);
                        void runSqlQuery(schemaSql);
                      }}
                    >
                      <Database aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                      List table schemas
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
                      <DropdownMenuItem onSelect={() => exportSqlResults("csv")}>
                        <FileSpreadsheet aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Export CSV
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => exportSqlResults("json")}>
                        <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        Export JSON
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      disabled={sqlRunning || sqlSyncing || datasets.length === 0 || !sqlText.trim()}
                      onClick={() => void runSqlQuery()}
                      size="xs"
                      type="button"
                    >
                      {sqlRunning || sqlSyncing ? (
                        <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
                      ) : (
                        <Play aria-hidden="true" className="size-3.5" />
                      )}
                      Run SQL
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Run SQL (Ctrl/⌘ + Enter)</TooltipContent>
                </Tooltip>
              </>
            ) : null}
          </div>
        }
        className="h-full max-md:[&>[data-slot=workspace-header]]:h-auto max-md:[&>[data-slot=workspace-header]]:flex-wrap max-md:[&>[data-slot=workspace-header]>div:first-child]:w-full max-md:[&>[data-slot=workspace-header]>div:first-child]:flex-none"
        purpose="result"
        title={
          <TabsList className="h-[50px] gap-0 border-b-0 normal-case tracking-normal max-md:h-10">
            <TabsTrigger
              className="h-full gap-1.5 py-0 first:pl-0 group-data-[orientation=horizontal]/tabs:after:!bottom-0"
              value="explorer"
            >
              <ListFilter aria-hidden="true" className="size-3.5" />
              Log Explorer
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                {filteredRows.length.toLocaleString()}
              </span>
            </TabsTrigger>
            <TabsTrigger
              className="h-full gap-1.5 py-0 group-data-[orientation=horizontal]/tabs:after:!bottom-0"
              value="groups"
            >
              <Layers aria-hidden="true" className="size-3.5" />
              Error Groups
              {errorGroups.length > 0 ? (
                <span className="rounded bg-destructive-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-destructive">
                  {errorGroups.length}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger
              className="h-full gap-1.5 py-0 group-data-[orientation=horizontal]/tabs:after:!bottom-0"
              value="sql"
            >
              <Terminal aria-hidden="true" className="size-3.5" />
              SQL Query
            </TabsTrigger>
          </TabsList>
        }
      >
        {datasets.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-6 text-center">
            {showPasteBox ? (
              <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 rounded-lg border border-border bg-card p-5 text-left">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ClipboardPaste aria-hidden="true" className="size-4 text-primary" />
                    <H3 className="text-sm">Paste raw logs or CSV</H3>
                  </div>
                  <Input
                    aria-label="File name for pasted logs"
                    className="w-44 font-mono text-xs max-md:w-full"
                    onChange={(event) => setPasteFileName(event.currentTarget.value)}
                    placeholder="pasted-logs.log"
                    value={pasteFileName}
                  />
                </div>
                <Textarea
                  aria-label="Paste log or CSV content"
                  autoFocus
                  className="min-h-[200px] font-mono text-xs"
                  onChange={(event) => setPasteText(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && pasteText.trim()) {
                      event.preventDefault();
                      handleLoadPastedLogs();
                    }
                  }}
                  placeholder="Paste JSONL, NDJSON, Nginx/Apache access or error logs, Syslog, key=value, or CSV/TSV rows…"
                  value={pasteText}
                />
                <div className="flex items-center justify-between gap-2 max-md:flex-wrap">
                  <Caption className="text-muted-foreground">
                    Parsed locally in your browser · Ctrl/⌘ + Enter to load
                  </Caption>
                  <div className="flex items-center gap-2">
                    <Button
                      onClick={() => {
                        setShowPasteBox(false);
                        setPasteText("");
                      }}
                      size="xs"
                      type="button"
                      variant="ghost"
                    >
                      Cancel
                    </Button>
                    <Button disabled={!pasteText.trim()} onClick={handleLoadPastedLogs} size="xs" type="button">
                      Load pasted logs
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mx-auto flex w-full max-w-xl flex-col items-center justify-center gap-4 rounded-lg border border-dashed border-border bg-muted/15 px-6 py-10 text-center">
                <div className="grid size-12 place-items-center rounded-lg border border-border bg-card text-primary">
                  <FileUp aria-hidden="true" className="size-6" />
                </div>
                <div className="flex max-w-md flex-col items-center space-y-1.5 text-center">
                  <H3 className="text-center">Drop .jsonl, .ndjson, .log, or .csv files here</H3>
                  <Muted className="text-center">
                    Inspect JSONL, Nginx/Apache, Syslog, key=value, or CSV/TSV logs locally — filter by regex, cluster
                    errors, and run cross-file SQL queries.
                  </Muted>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button onClick={() => fileInputRef.current?.click()} size="sm" type="button">
                    <FileUp aria-hidden="true" className="size-4" />
                    Upload files
                  </Button>
                  <Button onClick={() => setShowPasteBox(true)} size="sm" type="button" variant="outline">
                    <ClipboardPaste aria-hidden="true" className="size-4" />
                    Paste logs
                  </Button>
                  <Button
                    onClick={() => handleSelectStarter(STARTER_DATASETS[0].id)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <Database aria-hidden="true" className="size-4" />
                    Load starter dataset
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : activeTab === "explorer" ? (
          /* TAB 1: LOG EXPLORER */
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Single-row Filter Toolbar */}
            <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-muted/20 px-3 py-1.5">
              {/* Severity Level Toggle Chips */}
              <div aria-label="Filter by log level" className="flex items-center gap-1 max-md:flex-wrap" role="group">
                {LOG_LEVELS.map((level) => {
                  const active = activeLevels.includes(level);
                  const count = levelCounts[level];
                  return (
                    <button
                      aria-pressed={active}
                      className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 font-mono text-[11px] font-semibold transition ${levelChipClasses(level, active)}`}
                      key={level}
                      onClick={() => toggleLevel(level)}
                      type="button"
                    >
                      <span>{level}</span>
                      <span className="text-[10px] font-normal tabular-nums opacity-80">{count}</span>
                    </button>
                  );
                })}
              </div>

              {/* File Filter Select (hidden when only 1 file loaded) */}
              {datasets.length > 1 ? (
                <Select onValueChange={(val) => setFileFilterId(val)} value={fileFilterId}>
                  <SelectTrigger
                    aria-label="Filter by source file"
                    className="w-auto min-w-[118px] max-w-[168px]"
                    size="xs"
                  >
                    <SelectValue placeholder="All files" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All files ({datasets.length})</SelectItem>
                    {datasets.map((ds) => (
                      <SelectItem key={ds.id} value={ds.id}>
                        {ds.fileName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}

              {/* Regex / Text Search Input */}
              <div className="relative min-w-[150px] flex-1">
                <Input
                  aria-invalid={regexError ? true : undefined}
                  aria-label="Search logs with regex or text"
                  className={`text-xs font-mono ${searchInput ? "pr-7" : ""}`}
                  leadingIcon={<Search className="size-3.5" />}
                  onChange={(event) => setSearchInput(event.currentTarget.value)}
                  placeholder={useRegex ? "Filter regex (e.g. 50[24]|Timeout)…" : "Filter text across events…"}
                  value={searchInput}
                />
                {searchInput ? (
                  <button
                    aria-label="Clear search query"
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
                    onClick={() => setSearchInput("")}
                    type="button"
                  >
                    <X aria-hidden="true" className="size-3" />
                  </button>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Toggle regular expression search"
                      aria-pressed={useRegex}
                      className="shrink-0"
                      onClick={() => setUseRegex((v) => !v)}
                      size="icon-xs"
                      type="button"
                      variant={useRegex ? "secondary" : "outline"}
                    >
                      <Regex aria-hidden="true" className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {useRegex ? "Regex mode enabled (click for literal text)" : "Literal text mode (click for regex)"}
                  </TooltipContent>
                </Tooltip>

                {histogramBuckets.length > 0 ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label="Toggle event and error timeline"
                        aria-pressed={showTimeline}
                        className="shrink-0"
                        onClick={() => setShowTimeline((v) => !v)}
                        size="xs"
                        type="button"
                        variant={showTimeline ? "secondary" : "outline"}
                      >
                        <BarChart2 aria-hidden="true" className="size-3.5" />
                        <span>Timeline</span>
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {showTimeline ? "Hide Event & Error Timeline" : "Show Event & Error Timeline"}
                    </TooltipContent>
                  </Tooltip>
                ) : null}
              </div>

              {/* Safe Invalid Regex Badge */}
              {regexError ? (
                <span
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-destructive/35 bg-destructive-soft px-2 font-mono text-[11px] text-destructive"
                  role="alert"
                >
                  <AlertCircle aria-hidden="true" className="size-3 shrink-0" />
                  <span className="max-w-[200px] truncate">{`Invalid regex: ${regexError}`}</span>
                </span>
              ) : null}

              {/* Active Time Window Indicator */}
              {timeWindow ? (
                <span className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary/35 bg-accent px-2 font-mono text-[11px] text-primary">
                  <Clock aria-hidden="true" className="size-3 shrink-0" />
                  <span>{timeWindow.label}</span>
                  <button
                    aria-label="Clear time window filter"
                    className="rounded-sm p-0.5 hover:bg-primary/15"
                    onClick={() => setTimeWindow(null)}
                    type="button"
                  >
                    <X aria-hidden="true" className="size-3" />
                  </button>
                </span>
              ) : null}

              {/* Active Error Group Fingerprint Filter */}
              {fingerprintFilter ? (
                <span className="inline-flex h-8 items-center gap-1.5 rounded-md border border-destructive/35 bg-destructive-soft px-2 font-mono text-[11px] text-destructive">
                  <Filter aria-hidden="true" className="size-3 shrink-0" />
                  <span className="max-w-[180px] truncate">{fingerprintFilter}</span>
                  <button
                    aria-label="Clear error group filter"
                    className="rounded-sm p-0.5 hover:bg-destructive/15"
                    onClick={() => setFingerprintFilter(null)}
                    type="button"
                  >
                    <X aria-hidden="true" className="size-3" />
                  </button>
                </span>
              ) : null}
            </div>

            {/* Interactive Compact & Collapsible Error-Spike Timeline Histogram */}
            {showTimeline && histogramBuckets.length > 0 ? (
              <div className="shrink-0 border-b border-border bg-card">
                <div className="flex items-center justify-between gap-2 px-3 py-1 text-[11px] max-md:flex-wrap">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Overline className="shrink-0 text-[10px] leading-none text-muted-foreground">Timeline</Overline>
                    <div className="flex items-center gap-2 text-[10px] leading-none text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <span className="inline-block size-1.5 rounded-xs bg-primary/35" />
                        Normal
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="inline-block size-1.5 rounded-xs bg-warning" />
                        Warn
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="inline-block size-1.5 rounded-xs bg-destructive" />
                        Error
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] leading-none tabular-nums text-muted-foreground max-md:min-w-0 max-md:max-w-full max-md:shrink max-md:truncate">
                    {hoveredBucket ? (
                      <span>
                        {`${hoveredBucket.label} · ${hoveredBucket.total} events (${hoveredBucket.error} err, ${hoveredBucket.warn} warn)`}
                      </span>
                    ) : (
                      <span>
                        {`${histogramBuckets[0].label} → ${histogramBuckets[histogramBuckets.length - 1].label} · Click bar to filter`}
                      </span>
                    )}
                    {timeWindow ? (
                      <button
                        className="rounded px-1 py-0.5 font-sans text-[10px] font-medium text-primary hover:bg-accent"
                        onClick={() => setTimeWindow(null)}
                        type="button"
                      >
                        Reset
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="relative h-10 w-full select-none px-3 pb-1">
                  <svg
                    aria-label="Error spike timeline histogram"
                    className="h-full w-full overflow-visible"
                    preserveAspectRatio="none"
                    role="img"
                    viewBox={`0 0 ${Math.max(1, histogramBuckets.length) * 16} 36`}
                  >
                    <line
                      className="stroke-border"
                      strokeWidth="0.75"
                      x1="0"
                      x2={histogramBuckets.length * 16}
                      y1="35"
                      y2="35"
                    />
                    {histogramBuckets.map((bucket, idx) => {
                      const x = idx * 16 + 1.5;
                      const barW = 13;
                      const maxH = 32;
                      const totalH = bucket.total > 0 ? Math.max(2.5, (bucket.total / maxBucketTotal) * maxH) : 0;
                      const errH = bucket.total > 0 ? (bucket.error / bucket.total) * totalH : 0;
                      const warnH = bucket.total > 0 ? (bucket.warn / bucket.total) * totalH : 0;
                      const normH = Math.max(0, totalH - errH - warnH);

                      const isSelected =
                        timeWindow !== null &&
                        timeWindow.startMs === bucket.startMs &&
                        timeWindow.endMs === bucket.endMs;
                      const isDimmed = timeWindow !== null && !isSelected;

                      const yBase = 34;
                      const yErr = yBase - errH;
                      const yWarn = yErr - warnH;
                      const yNorm = yWarn - normH;

                      return (
                        <g
                          className="cursor-pointer"
                          key={bucket.index}
                          onClick={() => handleBucketClick(bucket)}
                          onMouseEnter={() => setHoveredBucket(bucket)}
                          onMouseLeave={() => setHoveredBucket(null)}
                          opacity={isDimmed ? 0.35 : 1}
                        >
                          <rect
                            className={
                              isSelected ? "fill-accent/60 stroke-primary" : "fill-transparent hover:fill-muted/50"
                            }
                            height="34"
                            rx="1.5"
                            strokeWidth={isSelected ? 1 : 0}
                            width={barW}
                            x={x}
                            y="0"
                          />
                          {normH > 0 ? (
                            <rect
                              className="fill-primary/35"
                              height={normH}
                              rx="1"
                              width={barW - 2}
                              x={x + 1}
                              y={yNorm}
                            />
                          ) : null}
                          {warnH > 0 ? (
                            <rect className="fill-warning" height={warnH} rx="1" width={barW - 2} x={x + 1} y={yWarn} />
                          ) : null}
                          {errH > 0 ? (
                            <rect
                              className="fill-destructive"
                              height={errH}
                              rx="1"
                              width={barW - 2}
                              x={x + 1}
                              y={yErr}
                            />
                          ) : null}
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>
            ) : null}

            {/* Log Table + Smooth Slide-In Event Detail Inspector */}
            <div className="min-h-0 flex-1 overflow-hidden max-md:min-h-[360px]">
              <SplitStack
                className="h-full min-h-0"
                defaultSize={65}
                maxSize={80}
                minSize={45}
                secondaryHidden={!selectedRow}
              >
                <div className="flex h-full min-h-0 min-w-0 flex-col">
                  <div
                    aria-label="Filtered log events"
                    className="min-h-0 flex-1 overflow-auto overscroll-contain [&_[data-slot=table-container]]:overflow-visible"
                    role="region"
                    tabIndex={0}
                  >
                    {(() => {
                      const showFileColumn = datasets.length > 1 && fileFilterId === "all" && !selectedRow;
                      return (
                        <Table
                          className={
                            selectedRow
                              ? "w-full min-w-[520px] table-fixed text-xs"
                              : "w-full table-fixed text-xs max-md:min-w-[600px]"
                          }
                        >
                          <TableHeader>
                            <TableRow>
                              <TableHead className="sticky top-0 z-10 w-[132px] bg-card px-2 py-1.5 font-mono text-[11px]">
                                Timestamp
                              </TableHead>
                              <TableHead className="sticky top-0 z-10 w-[58px] bg-card px-2 py-1.5 text-[11px]">
                                Level
                              </TableHead>
                              <TableHead className="sticky top-0 z-10 w-[96px] bg-card px-2 py-1.5 text-[11px]">
                                Service
                              </TableHead>
                              <TableHead className="sticky top-0 z-10 w-[50px] bg-card px-2 py-1.5 text-right font-mono text-[11px]">
                                Status
                              </TableHead>
                              <TableHead className="sticky top-0 z-10 w-[64px] bg-card px-2 py-1.5 text-right font-mono text-[11px]">
                                Latency
                              </TableHead>
                              <TableHead className="sticky top-0 z-10 bg-card px-2.5 py-1.5 text-[11px]">
                                Message
                              </TableHead>
                              {showFileColumn ? (
                                <TableHead className="sticky top-0 z-10 w-[96px] bg-card px-2 py-1.5 font-mono text-[11px]">
                                  File
                                </TableHead>
                              ) : null}
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {pagedLogRows.length === 0 ? (
                              <TableRow>
                                <TableCell
                                  className="px-2.5 py-10 text-center text-xs text-muted-foreground"
                                  colSpan={showFileColumn ? 7 : 6}
                                >
                                  No log events match your active filters.
                                </TableCell>
                              </TableRow>
                            ) : (
                              pagedLogRows.map((row) => {
                                const isSelected = selectedRow?.id === row.id;
                                return (
                                  <TableRow
                                    className={`cursor-pointer transition-colors ${
                                      isSelected
                                        ? "bg-accent/70"
                                        : row.level === "ERROR"
                                          ? "bg-destructive-soft/20 hover:bg-destructive-soft/35"
                                          : row.level === "WARN"
                                            ? "bg-warning-soft/15 hover:bg-warning-soft/30"
                                            : "hover:bg-muted/40"
                                    }`}
                                    key={row.id}
                                    onClick={() => setSelectedRowId((curr) => (curr === row.id ? null : row.id))}
                                  >
                                    <TableCell className="truncate px-2 py-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                                      {formatTimestampCompact(row.timestamp)}
                                    </TableCell>
                                    <TableCell className="whitespace-nowrap px-2 py-1.5">
                                      <span
                                        className={`inline-flex items-center rounded border px-1.5 py-0 font-mono text-[10px] leading-4 font-semibold ${levelBadgeClasses(row.level)}`}
                                      >
                                        {row.level}
                                      </span>
                                    </TableCell>
                                    <TableCell className="truncate px-2 py-1.5 font-mono text-[11px] text-foreground">
                                      {row.service ?? <span className="text-muted-foreground">—</span>}
                                    </TableCell>
                                    <TableCell className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-[11px] tabular-nums">
                                      {row.status !== null ? (
                                        <span className={statusCodeClasses(row.status)}>{row.status}</span>
                                      ) : (
                                        <span className="text-muted-foreground">—</span>
                                      )}
                                    </TableCell>
                                    <TableCell className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                                      {row.latency_ms !== null ? (
                                        <span className={row.latency_ms >= 1000 ? "font-semibold text-warning" : ""}>
                                          {`${row.latency_ms}ms`}
                                        </span>
                                      ) : (
                                        "—"
                                      )}
                                    </TableCell>
                                    <TableCell className="overflow-hidden px-2.5 py-1.5 font-mono text-[11px] text-foreground">
                                      <div className="flex min-w-0 items-center gap-1.5">
                                        {row.stack ? (
                                          <span className="shrink-0 rounded border border-destructive/30 bg-destructive-soft px-1 py-0 text-[9px] leading-3.5 font-semibold text-destructive">
                                            STACK
                                          </span>
                                        ) : null}
                                        <span className="min-w-0 truncate">{row.message}</span>
                                      </div>
                                    </TableCell>
                                    {showFileColumn ? (
                                      <TableCell className="truncate px-2 py-1.5 font-mono text-[10px] text-muted-foreground">
                                        {row.fileName}
                                      </TableCell>
                                    ) : null}
                                  </TableRow>
                                );
                              })
                            )}
                          </TableBody>
                        </Table>
                      );
                    })()}
                  </div>

                  {/* Slim Pagination Footer (only when > 1 page) */}
                  {logTotalPages > 1 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-3 py-1 text-xs text-muted-foreground">
                      <span className="tabular-nums">
                        {`Showing ${(logStartIdx + 1).toLocaleString()}–${Math.min(logStartIdx + logPageSize, filteredRows.length).toLocaleString()} of ${filteredRows.length.toLocaleString()} events`}
                      </span>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Select
                          onValueChange={(val) => {
                            const n = Number(val);
                            if (Number.isFinite(n) && n > 0) {
                              setLogPageSize(n);
                              setLogPage(1);
                            }
                          }}
                          value={String(logPageSize)}
                        >
                          <SelectTrigger aria-label="Log rows per page" className="w-auto min-w-[92px]" size="xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {LOG_PAGE_SIZE_OPTIONS.map((opt) => (
                              <SelectItem key={opt} value={String(opt)}>
                                {`${opt} / page`}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>

                        <div className="flex items-center gap-1">
                          <Button
                            disabled={safeLogPage <= 1}
                            onClick={() => setLogPage((p) => Math.max(1, p - 1))}
                            size="xs"
                            type="button"
                            variant="outline"
                          >
                            <ChevronLeft aria-hidden="true" className="size-3.5" />
                            Prev
                          </Button>
                          <span className="px-1.5 font-mono text-[11px] tabular-nums">
                            {`Page ${safeLogPage} / ${logTotalPages}`}
                          </span>
                          <Button
                            disabled={safeLogPage >= logTotalPages}
                            onClick={() => setLogPage((p) => Math.min(logTotalPages, p + 1))}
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
                  ) : null}
                </div>

                <div className="flex h-full min-h-0 min-w-0 flex-col bg-card">
                  {selectedRow ? (
                    <>
                      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/20 px-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${levelBadgeClasses(selectedRow.level)}`}
                          >
                            {selectedRow.level}
                          </span>
                          <span className="truncate font-mono text-[11px] text-muted-foreground">
                            {`${selectedRow.fileName}:${selectedRow.lineNumber}`}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                aria-label="Copy event JSON"
                                onClick={() =>
                                  void copyText(
                                    JSON.stringify(
                                      {
                                        timestamp: selectedRow.timestamp,
                                        level: selectedRow.level,
                                        service: selectedRow.service,
                                        status: selectedRow.status,
                                        latency_ms: selectedRow.latency_ms,
                                        message: selectedRow.message,
                                        stack: selectedRow.stack,
                                        fields: selectedRow.fields,
                                      },
                                      null,
                                      2,
                                    ),
                                    "event JSON",
                                  )
                                }
                                size="icon-xs"
                                type="button"
                                variant="ghost"
                              >
                                <Copy aria-hidden="true" className="size-3.5" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Copy event JSON</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                aria-label="Close inspector"
                                onClick={() => setSelectedRowId(null)}
                                size="icon-xs"
                                type="button"
                                variant="ghost"
                              >
                                <X aria-hidden="true" className="size-3.5" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Close detail panel</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>

                      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
                        {/* Message */}
                        <div className="space-y-1">
                          <Overline className="text-[10px] text-muted-foreground">Message</Overline>
                          <div className="rounded-md border border-border bg-muted/25 p-2.5 font-mono text-[11px] leading-relaxed break-words text-foreground">
                            {selectedRow.message}
                          </div>
                        </div>

                        {/* Stack Trace */}
                        {selectedRow.stack ? (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <Overline className="text-[10px] text-destructive">Stack Trace</Overline>
                              <Button
                                className="h-5 px-1.5 text-[10px]"
                                onClick={() => void copyText(selectedRow.stack ?? "", "stack trace")}
                                size="xs"
                                type="button"
                                variant="ghost"
                              >
                                <Copy aria-hidden="true" className="size-3" />
                                Copy
                              </Button>
                            </div>
                            <pre className="overflow-x-auto rounded-md border border-destructive/30 bg-destructive-soft/30 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground">
                              {selectedRow.stack}
                            </pre>
                          </div>
                        ) : null}

                        {/* Structured Fields */}
                        <div className="space-y-1">
                          <Overline className="text-[10px] text-muted-foreground">Structured Fields</Overline>
                          <div className="divide-y divide-border overflow-hidden rounded-md border border-border">
                            {[
                              ["timestamp", selectedRow.timestamp],
                              ["service", selectedRow.service],
                              ["status", selectedRow.status !== null ? String(selectedRow.status) : null],
                              ["latency_ms", selectedRow.latency_ms !== null ? `${selectedRow.latency_ms} ms` : null],
                              ["table", selectedRow.tableName],
                              ...Object.entries(selectedRow.fields)
                                .filter(
                                  ([k]) =>
                                    ![
                                      "timestamp",
                                      "service",
                                      "status",
                                      "latency_ms",
                                      "message",
                                      "stack",
                                      "level",
                                    ].includes(k),
                                )
                                .map(([k, v]) => [k, v === null ? null : String(v)] as const),
                            ]
                              .filter(([, val]) => val !== null && val !== "")
                              .map(([key, val]) => (
                                <div className="flex items-start justify-between gap-3 px-2.5 py-1.5" key={key}>
                                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{key}</span>
                                  <span className="min-w-0 text-right font-mono text-[11px] break-all text-foreground">
                                    {val}
                                  </span>
                                </div>
                              ))}
                          </div>
                        </div>

                        {/* Raw Payload */}
                        <div className="space-y-1">
                          <Overline className="text-[10px] text-muted-foreground">Raw Event</Overline>
                          <pre className="overflow-x-auto rounded-md border border-border bg-muted/20 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-foreground">
                            {selectedRow.raw.startsWith("{") ? (
                              <SyntaxHighlight
                                code={(() => {
                                  try {
                                    return JSON.stringify(JSON.parse(selectedRow.raw), null, 2);
                                  } catch {
                                    return selectedRow.raw;
                                  }
                                })()}
                                language="json"
                              />
                            ) : (
                              selectedRow.raw
                            )}
                          </pre>
                        </div>
                      </div>
                    </>
                  ) : null}
                </div>
              </SplitStack>
            </div>
          </div>
        ) : activeTab === "groups" ? (
          /* TAB 2: ERROR GROUPS (STACK-TRACE CLUSTERING) */
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-border">
              {errorGroups.length === 0 ? (
                <div className="flex h-full min-h-64 flex-col items-center justify-center gap-2 p-6 text-center">
                  <AlertTriangle aria-hidden="true" className="size-7 text-muted-foreground/50" />
                  <Strong className="text-center text-sm">No ERROR or WARN events detected</Strong>
                  <Muted className="text-center text-xs">All loaded events are INFO or DEBUG severity.</Muted>
                </div>
              ) : (
                errorGroups.map((group) => {
                  const expanded = expandedGroupIds.has(group.id);
                  return (
                    <div className="px-4 py-3 transition-colors hover:bg-muted/20" key={group.id}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${levelBadgeClasses(group.level)}`}
                            >
                              {group.level}
                            </span>
                            <span className="font-mono text-xs font-medium text-foreground break-words">
                              {group.fingerprint}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                            {group.services.length > 0 ? (
                              <span className="inline-flex items-center gap-1">
                                <span>Services:</span>
                                {group.services.map((svc) => (
                                  <span
                                    className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                                    key={svc}
                                  >
                                    {svc}
                                  </span>
                                ))}
                              </span>
                            ) : null}
                            <span className="font-mono text-[10px] tabular-nums">
                              {`First: ${formatTimestampCompact(group.firstSeen)} · Last: ${formatTimestampCompact(group.lastSeen)}`}
                            </span>
                            <span className="font-mono text-[10px]">{group.files.join(", ")}</span>
                          </div>
                        </div>

                        {/* Count, Percentage Share Bar & Actions */}
                        <div className="flex shrink-0 items-center gap-3 max-md:w-full max-md:flex-wrap max-md:justify-between">
                          <div className="w-28 space-y-1 text-right max-md:text-left">
                            <div className="flex items-baseline justify-end gap-1.5 font-mono tabular-nums">
                              <span className="text-xs font-semibold text-foreground">{group.count}</span>
                              <span className="text-[10px] text-muted-foreground">{`${group.sharePct}%`}</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-xs bg-muted">
                              <div
                                className={group.level === "ERROR" ? "h-full bg-destructive" : "h-full bg-warning"}
                                style={{ width: `${Math.max(4, Math.min(100, group.sharePct))}%` }}
                              />
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 max-md:flex-wrap">
                            <Button
                              onClick={() =>
                                setExpandedGroupIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(group.id)) next.delete(group.id);
                                  else next.add(group.id);
                                  return next;
                                })
                              }
                              size="xs"
                              type="button"
                              variant="outline"
                            >
                              {expanded ? "Hide sample" : "Sample"}
                            </Button>
                            <Button
                              onClick={() => handleFilterGroupInExplorer(group)}
                              size="xs"
                              type="button"
                              variant="secondary"
                            >
                              <Filter aria-hidden="true" className="size-3" />
                              Filter in Explorer
                            </Button>
                          </div>
                        </div>
                      </div>

                      {expanded ? (
                        <div className="mt-3 space-y-2 rounded-md border border-border bg-muted/20 p-3">
                          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                            <span className="font-mono">
                              {`Sample from ${group.sampleRow.fileName}:${group.sampleRow.lineNumber}`}
                            </span>
                            <Button
                              className="h-5 px-1.5 text-[10px]"
                              onClick={() => void copyText(group.sampleRow.raw, "sample event")}
                              size="xs"
                              type="button"
                              variant="ghost"
                            >
                              <Copy aria-hidden="true" className="size-3" />
                              Copy raw
                            </Button>
                          </div>
                          <div className="font-mono text-[11px] text-foreground break-words">
                            {group.sampleRow.message}
                          </div>
                          {group.sampleRow.stack ? (
                            <pre className="overflow-x-auto rounded border border-destructive/25 bg-destructive-soft/25 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground">
                              {group.sampleRow.stack}
                            </pre>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          /* TAB 3: SQL QUERY STUDIO */
          <div
            className="flex min-h-0 flex-1 flex-col max-md:min-h-[480px]"
            onKeyDownCapture={(event: KeyboardEvent<HTMLDivElement>) => {
              if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
              event.preventDefault();
              event.stopPropagation();
              void runSqlQuery();
            }}
          >
            <ResizablePanelGroup className="min-h-0 flex-1 max-md:min-h-[480px]" orientation="vertical">
              {/* Editor Pane (35%) */}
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
                      find: (source) => splitStatements(source).map(({ start, end }) => ({ from: start, to: end })),
                      onRun: ({ from, to }) => {
                        const statementSql = sqlTextRef.current.slice(from, to).trim();
                        if (statementSql) void runSqlQuery(statementSql);
                      },
                      onRunAll: () => {
                        void runSqlQuery();
                      },
                      onExplain: ({ from, to }, mode) => {
                        const statementSql = sqlTextRef.current.slice(from, to).trim();
                        if (!statementSql) return;
                        const prefix = mode === "plan" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ";
                        void runSqlQuery(`${prefix}${statementSql}`);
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

              {/* Query Output Pane (65%) */}
              <ResizablePanel className="min-h-0 min-w-0 overflow-hidden" defaultSize="65%" minSize="25%">
                <div className="flex h-full min-h-0 flex-col max-md:min-h-[240px]">
                  <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-1.5 text-xs max-md:flex-wrap">
                    <div className="flex min-w-0 items-center gap-2">
                      {querySets.length > 1 ? (
                        <Tabs
                          onValueChange={(val) => {
                            setResultSetTab(val);
                            setSqlPage(1);
                          }}
                          value={String(activeSetIndex)}
                        >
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
                      {sqlSyncing ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                          <LoaderCircle aria-hidden="true" className="size-3 animate-spin" />
                          Indexing tables…
                        </span>
                      ) : null}
                    </div>

                    {queryOutcome ? (
                      <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                        <span>{`${queryOutcome.durationMs} ms`}</span>
                        {activeQuerySet ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {`${activeQuerySet.totalRows.toLocaleString()} ${activeQuerySet.totalRows === 1 ? "row" : "rows"}`}
                            </span>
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
                    aria-label="SQL query output"
                    className="min-h-0 flex-1 overflow-auto overscroll-contain [&_[data-slot=table-container]]:overflow-visible"
                    role="region"
                    tabIndex={0}
                  >
                    {!queryOutcome && !queryError ? (
                      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                        <Muted className="text-center">
                          {sqlSyncedKey
                            ? "Write a SQL query above and click Run SQL (Ctrl/⌘ + Enter) to see results."
                            : "Preparing SQL tables from your loaded files…"}
                        </Muted>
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
                                  className="sticky top-0 z-10 bg-card px-2.5 py-1.5 font-mono text-[11px] whitespace-nowrap"
                                  key={`${col}-${idx}`}
                                >
                                  {col}
                                </TableHead>
                              ))}
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {pagedSqlRows.length === 0 ? (
                              <TableRow>
                                <TableCell
                                  className="px-2.5 py-8 text-center text-xs text-muted-foreground"
                                  colSpan={Math.max(1, activeQuerySet.columns.length)}
                                >
                                  Query returned 0 rows.
                                </TableCell>
                              </TableRow>
                            ) : (
                              pagedSqlRows.map((row, rIdx) => (
                                <TableRow key={rIdx}>
                                  {row.map((cell, cIdx) => (
                                    <TableCell
                                      className="max-w-xs cursor-pointer truncate px-2.5 py-1.5 font-mono text-xs hover:bg-muted/40"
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

                  {/* Paginated SQL Output Footer (only when > 1 page) */}
                  {activeQuerySet && sqlTotalPages > 1 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-3 py-1 text-xs text-muted-foreground">
                      <span className="tabular-nums">
                        {`Showing ${(sqlStartIdx + 1).toLocaleString()}–${Math.min(sqlStartIdx + sqlPageSize, sqlRows.length).toLocaleString()} of ${sqlRows.length.toLocaleString()} rows`}
                      </span>
                      <div className="flex items-center gap-1.5 max-md:flex-wrap">
                        <Select
                          onValueChange={(val) => {
                            const n = Number(val);
                            if (Number.isFinite(n) && n > 0) {
                              setSqlPageSize(n);
                              setSqlPage(1);
                            }
                          }}
                          value={String(sqlPageSize)}
                        >
                          <SelectTrigger
                            aria-label="Query output rows per page"
                            className="w-auto min-w-[92px]"
                            size="xs"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {LOG_PAGE_SIZE_OPTIONS.map((opt) => (
                              <SelectItem key={opt} value={String(opt)}>
                                {`${opt} / page`}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <div className="flex items-center gap-1">
                          <Button
                            disabled={safeSqlPage <= 1}
                            onClick={() => setSqlPage((p) => Math.max(1, p - 1))}
                            size="xs"
                            type="button"
                            variant="outline"
                          >
                            <ChevronLeft aria-hidden="true" className="size-3.5" />
                            Prev
                          </Button>
                          <span className="px-1.5 font-mono text-[11px] tabular-nums">
                            {`Page ${safeSqlPage} / ${sqlTotalPages}`}
                          </span>
                          <Button
                            disabled={safeSqlPage >= sqlTotalPages}
                            onClick={() => setSqlPage((p) => Math.min(sqlTotalPages, p + 1))}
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
                  ) : null}
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>
          </div>
        )}
      </WorkspaceSurface>
    </Tabs>
  );

  return (
    <TooltipProvider>
      <div
        className="relative flex h-full min-h-0 flex-col"
        onDragEnter={onDragEnter}
        onDragLeave={onDragLeave}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <input
          accept=".jsonl,.ndjson,.json,.log,.txt,.csv,.tsv,application/json,text/csv,text/plain"
          className="sr-only"
          multiple
          onChange={(event) => {
            if (event.currentTarget.files && event.currentTarget.files.length > 0) {
              void ingestFiles(event.currentTarget.files, false);
            }
            event.currentTarget.value = "";
          }}
          ref={fileInputRef}
          tabIndex={-1}
          type="file"
        />

        {dragActive ? (
          <div className="pointer-events-none absolute inset-0 z-40 grid place-items-center border-2 border-primary bg-accent/95">
            <div className="grid max-w-md justify-items-center gap-3 px-6 text-center">
              <span className="grid size-12 place-items-center rounded-lg bg-primary text-primary-foreground">
                <FileUp aria-hidden="true" className="size-6" />
              </span>
              <H3>Drop log or CSV files to add tables</H3>
              <Muted>
                JSONL, NDJSON, Nginx/Apache logs, Syslog, key=value, and CSV/TSV files are parsed locally in your
                browser.
              </Muted>
            </div>
          </div>
        ) : null}

        <SplitStack
          className="min-h-0 flex-1"
          collapsible
          collapseLabel="Files & Tables"
          collapseSide="primary"
          defaultSize={20}
          maxSize={32}
          minSize={15}
          storageKey="canopy:log-sql-sidebar"
        >
          {/* Left Sidebar: Loaded Files & SQL Table Schemas */}
          <WorkspaceSurface
            actions={
              <div className="flex items-center gap-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Add log or CSV files"
                      disabled={ingesting}
                      onClick={() => fileInputRef.current?.click()}
                      size="icon-xs"
                      type="button"
                      variant="outline"
                    >
                      <Plus aria-hidden="true" className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Add log or CSV files</TooltipContent>
                </Tooltip>
                {datasets.length > 0 ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label="Clear all files"
                        disabled={ingesting}
                        onClick={handleClearAll}
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Clear all files</TooltipContent>
                  </Tooltip>
                ) : null}
              </div>
            }
            className="h-full"
            purpose="source"
            title={
              <span className="inline-flex items-center gap-1.5 truncate">
                <Database aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                <span className="truncate">Files &amp; Tables</span>
                <Badge className="font-mono text-[10px]" variant="secondary">
                  {datasets.length}
                </Badge>
              </span>
            }
          >
            <div className="flex min-h-0 flex-1 flex-col">
              {/* Loaded File List — sizes to content so active table schema starts immediately below */}
              {datasets.length === 0 ? (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 p-4 text-center">
                  <Database aria-hidden="true" className="size-5 text-muted-foreground/60" />
                  <Muted className="text-center text-xs">No files loaded yet.</Muted>
                  <Button
                    disabled={ingesting}
                    onClick={() => fileInputRef.current?.click()}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    <Plus aria-hidden="true" className="size-3.5" />
                    Add files
                  </Button>
                </div>
              ) : (
                <div className="max-h-[42%] shrink-0 overflow-y-auto divide-y divide-border max-md:max-h-56">
                  {datasets.map((ds) => {
                    const active = selectedFileSchema?.id === ds.id;
                    return (
                      <div
                        className={`group px-2.5 py-2 transition-colors ${active ? "bg-accent/55" : "hover:bg-muted/40"}`}
                        key={ds.id}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <button
                            className="min-w-0 flex-1 text-left"
                            onClick={() => setSelectedFileSchemaId(ds.id)}
                            type="button"
                          >
                            <div className="flex items-center gap-1.5">
                              <FileText aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                              <span className="truncate text-xs font-medium text-foreground">{ds.fileName}</span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              <span className="rounded border border-border bg-card px-1.5 py-0 font-mono text-[10px] leading-4 text-primary">
                                {ds.tableName}
                              </span>
                              <span className="rounded bg-muted px-1 py-0 font-mono text-[9px] leading-4 uppercase text-muted-foreground">
                                {ds.format}
                              </span>
                              <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                {`${ds.rowCount.toLocaleString()} rows`}
                              </span>
                              {ds.errorCount > 0 ? (
                                <span className="rounded bg-destructive-soft px-1 py-0 font-mono text-[10px] leading-4 font-semibold tabular-nums text-destructive">
                                  {`${ds.errorCount} err`}
                                </span>
                              ) : null}
                            </div>
                          </button>

                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                aria-label={`Remove ${ds.fileName}`}
                                className="shrink-0 opacity-70 hover:opacity-100"
                                onClick={() => handleRemoveFile(ds.id)}
                                size="icon-xs"
                                type="button"
                                variant="ghost"
                              >
                                <Trash2 aria-hidden="true" className="size-3.5" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{`Remove ${ds.fileName}`}</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Selected Table Column Schema Inspector — flat rows starting immediately below file list */}
              {selectedFileSchema ? (
                <div className="flex min-h-0 flex-1 flex-col border-t border-border bg-muted/15">
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-2.5 py-1.5">
                    <Overline className="truncate text-[10px] text-muted-foreground">
                      {`${selectedFileSchema.tableName} · ${selectedFileSchema.columns.length} cols`}
                    </Overline>
                    <Caption className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {formatBytes(selectedFileSchema.sizeBytes)}
                    </Caption>
                  </div>
                  <ul className="min-h-0 flex-1 overflow-y-auto divide-y divide-border">
                    {selectedFileSchema.columns.map((col) => (
                      <li key={col.name}>
                        <button
                          className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent/35"
                          onClick={() => void copyText(col.name, `column "${col.name}"`)}
                          type="button"
                        >
                          <span className="truncate font-mono text-[11px] font-medium text-foreground">{col.name}</span>
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{col.sqlType}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </WorkspaceSurface>

          {/* Right Main Panel: Log Explorer / Error Groups / SQL Query */}
          {mainPanel}
        </SplitStack>
      </div>
    </TooltipProvider>
  );
}

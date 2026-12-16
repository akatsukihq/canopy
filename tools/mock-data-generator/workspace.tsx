"use client";

import {
  ArrowRight,
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns3,
  Copy,
  Database,
  Download,
  FileCode2,
  FileUp,
  Globe,
  Info,
  KeyRound,
  Link2,
  LoaderCircle,
  MoreHorizontal,
  Network,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import { Dialog } from "radix-ui";
import { useEffect, useMemo, useRef, useState } from "react";

import { CodeEditor } from "@/components/content/CodeEditor";
import type { ErDiagramExportHandle, ErForeignKeyInfo, ErSchema } from "@/components/database/ErDiagramView";
import { downloadResultContent } from "@/components/ResultView";
import { SplitStack } from "@/components/Stacks";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import { useMobileWorkbench } from "@/components/ui/components/mobile-workbench-dock";
import {
  Badge,
  Button,
  Caption,
  CheckboxControl,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  Muted,
  Overline,
  Popover,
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
  WorkspacePanelHeader,
  toast,
} from "@/components/ui/index.tsx";
import {
  buildCreateTableSql,
  EXPORT_FORMATS,
  exportDataset,
  type ExportFormat,
  type ExportScope,
  type SqlDialect,
} from "./exporters";
import { createRandomSeed, generateDataset } from "./generator";
import { importSchemaFromSource, type ImportFormat } from "./importSchema";
import { LiveApiPanel } from "./LiveApiPanel";
import { getPresetById, SCHEMA_PRESETS, type PresetId } from "./presets";
import {
  clampNullPercent,
  clampRowCount,
  GENERATOR_CATALOG,
  GENERATOR_GROUPS,
  GENERATOR_MAP,
  MAX_ROW_COUNT,
  normalizeSchema,
  parseFkTarget,
  sanitizeIdentifier,
  topologicalSortTables,
  type CellValue,
  type ColumnSpec,
  type ForeignKeyDistribution,
  type GeneratorKind,
  type MockSchema,
  type TableSpec,
} from "./schema";
import { buildSqliteDatabaseBytes } from "./sqliteExport";

type StudioTab = "schema" | "preview" | "er" | "export" | "api";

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

function generatorToErType(generator: GeneratorKind): string {
  switch (generator) {
    case "uuid":
      return "uuid";
    case "ulid":
      return "ulid";
    case "auto_increment":
      return "serial";
    case "integer":
      return "integer";
    case "decimal":
      return "decimal";
    case "boolean":
      return "boolean";
    case "datetime":
      return "timestamp";
    case "weighted_enum":
      return "enum";
    case "foreign_key":
      return "fk";
    case "email":
      return "email";
    case "ipv4":
      return "inet";
    case "url":
      return "url";
    case "regex":
      return "pattern";
    case "formula":
      return "formula";
    default:
      return "varchar";
  }
}

function mockSchemaToErSchema(schema: MockSchema): ErSchema {
  return {
    label: schema.seed.trim() ? `mock-schema (${schema.seed.trim()})` : "mock-schema",
    tables: schema.tables.map((tbl) => {
      const foreignKeys: ErForeignKeyInfo[] = [];
      tbl.columns.forEach((col, idx) => {
        if (col.generator !== "foreign_key") return;
        const parsed = parseFkTarget(col.options, col.fkDistribution);
        if (!parsed) return;
        foreignKeys.push({
          id: idx,
          seq: 0,
          table: parsed.table,
          from: col.name,
          to: parsed.column,
          onUpdate: "",
          onDelete: "",
        });
      });

      return {
        name: tbl.name,
        rowCount: tbl.rowCount,
        columns: tbl.columns.map((col) => ({
          name: col.name,
          type: generatorToErType(col.generator),
          notnull: Boolean(col.primaryKey) || col.nullPercent === 0,
          pk: col.primaryKey ? 1 : 0,
        })),
        foreignKeys,
      };
    }),
  };
}

const PREVIEW_PAGE_SIZES = [25, 50, 100, 250] as const;
const EXPORT_PREVIEW_ROW_CAP = 50;
const QUICK_ROW_COUNTS = [25, 100, 1000, 10000] as const;

const IMPORT_SAMPLES: Record<"sql" | "prisma" | "json", string> = {
  sql: `CREATE TABLE teams (
  id uuid PRIMARY KEY,
  name varchar(120) NOT NULL UNIQUE,
  plan varchar(32) NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE members (
  id uuid PRIMARY KEY,
  team_id uuid NOT NULL REFERENCES teams(id),
  first_name varchar(80) NOT NULL,
  last_name varchar(80) NOT NULL,
  email varchar(255) NOT NULL UNIQUE,
  role varchar(32) NOT NULL,
  is_active boolean NOT NULL
);`,
  prisma: `enum SubscriptionTier {
  free
  pro
  enterprise
}

model Organization {
  id        String           @id @default(uuid())
  name      String           @unique
  tier      SubscriptionTier
  createdAt DateTime         @map("created_at")
  invoices  Invoice[]

  @@map("organizations")
}

model Invoice {
  id             String       @id @default(ulid())
  organizationId String       @map("organization_id")
  amount         Decimal
  status         String
  issuedAt       DateTime     @map("issued_at")
  organization   Organization @relation(fields: [organizationId], references: [id])

  @@map("invoices")
}`,
  json: `{
  "customers": [
    {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "full_name": "Maya Patel",
      "email": "maya.patel@acme.io",
      "city": "San Francisco",
      "is_active": true,
      "created_at": "2026-02-14T09:30:00Z"
    }
  ],
  "orders": [
    {
      "id": 1001,
      "customer_id": "550e8400-e29b-41d4-a716-446655440000",
      "total_price": 149.95,
      "status": "paid",
      "ordered_at": "2026-03-01T14:15:00Z"
    }
  ]
}`,
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatCellText(value: CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

function makeUid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function nextUniqueName(base: string, existing: readonly string[]): string {
  const lowerSet = new Set(existing.map((n) => n.toLowerCase()));
  if (!lowerSet.has(base.toLowerCase())) return base;
  let counter = 2;
  while (lowerSet.has(`${base}_${counter}`.toLowerCase())) counter++;
  return `${base}_${counter}`;
}

function resolveInitialSchema(inputText: string, seedSetting: unknown): MockSchema {
  const trimmed = inputText.trim();
  const seedOverride = typeof seedSetting === "string" && seedSetting.trim() ? seedSetting.trim() : undefined;
  if (trimmed) {
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as { seed?: unknown };
        const hasExplicitJsonSeed = typeof parsed?.seed === "string" && parsed.seed.trim().length > 0;
        const normalized = normalizeSchema(parsed);
        if (normalized) {
          return hasExplicitJsonSeed ? normalized : seedOverride ? { ...normalized, seed: seedOverride } : normalized;
        }
      } catch {
        // Fall through
      }
    }
    const imported = importSchemaFromSource(trimmed, "auto");
    if (imported.ok) {
      return {
        seed: seedOverride ?? "mock-2026",
        tables: imported.tables,
      };
    }
  }
  return {
    seed: seedOverride ?? "mock-2026",
    tables: [],
  };
}

interface DraftColumnRow {
  readonly id: string;
  readonly name: string;
  readonly generator: GeneratorKind;
  readonly options: string;
  readonly fkDistribution: ForeignKeyDistribution;
  readonly primaryKey: boolean;
  readonly notNull: boolean;
  readonly unique: boolean;
  readonly references: string;
}

let draftColSeq = 1;

function createDraftColumn(partial?: Partial<DraftColumnRow>): DraftColumnRow {
  draftColSeq += 1;
  return {
    id: `draft_col_${draftColSeq}`,
    name: "",
    generator: "full_name",
    options: "",
    fkDistribution: "uniform",
    primaryKey: false,
    notNull: true,
    unique: false,
    references: "",
    ...partial,
  };
}

function createInitialDraftColumns(): DraftColumnRow[] {
  return [
    createDraftColumn({ name: "id", generator: "uuid", primaryKey: true, notNull: true, unique: true }),
    createDraftColumn({ name: "name", generator: "full_name", primaryKey: false, notNull: true, unique: false }),
  ];
}

export default function MockDataGeneratorWorkspace(props: WorkspaceProps) {
  const { input, lifecycle, saveContext, settings, onInputChange, onSettingChange, onToolbarActionsChange } = props;

  const initialSchema = useMemo(
    () => resolveInitialSchema(input.text, settings.seed),
    // Initialize once from incoming input/settings; subsequent edits are driven by studio state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [schema, setSchema] = useState<MockSchema>(initialSchema);
  const [selectedTableId, setSelectedTableId] = useState<string>(initialSchema.tables[0]?.id ?? "");
  const [activeTab, setActiveTab] = useState<StudioTab>("schema");
  const [regenNonce, setRegenNonce] = useState(0);

  // Table inline rename state
  const [renamingTableId, setRenamingTableId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // New table popover state (mirrors erd-studio New table flow)
  const [showNewTablePopover, setShowNewTablePopover] = useState(false);
  const [newTableName, setNewTableName] = useState("");
  const [newTableRowCount, setNewTableRowCount] = useState(50);
  const [newTableColumns, setNewTableColumns] = useState<DraftColumnRow[]>(() => createInitialDraftColumns());

  // Preview state
  const [previewSearch, setPreviewSearch] = useState("");
  const [previewPage, setPreviewPage] = useState(1);
  const [previewPageSize, setPreviewPageSize] = useState<number>(50);

  // Export state
  const [exportFormat, setExportFormat] = useState<ExportFormat>(() => {
    const candidate = settings.exportFormat;
    return typeof candidate === "string" && EXPORT_FORMATS.some((f) => f.id === candidate)
      ? (candidate as ExportFormat)
      : "json";
  });
  const [exportScope, setExportScope] = useState<ExportScope>("all");
  const [sqlDialect, setSqlDialect] = useState<SqlDialect>(() => {
    const candidate = settings.sqlDialect;
    return candidate === "postgresql" || candidate === "sqlite" || candidate === "mysql" ? candidate : "postgresql";
  });
  const [prettyJson, setPrettyJson] = useState(true);
  const [copiedExport, setCopiedExport] = useState(false);
  const [buildingSqlite, setBuildingSqlite] = useState(false);

  // Import Schema modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<ImportFormat>("auto");
  const [importSource, setImportSource] = useState(IMPORT_SAMPLES.sql);
  const [activeImportPresetId, setActiveImportPresetId] = useState<PresetId | null>(null);

  const schemaRef = useRef<MockSchema>(schema);
  schemaRef.current = schema;
  const inputRef = useRef(input);
  inputRef.current = input;
  const onInputChangeRef = useRef(onInputChange);
  onInputChangeRef.current = onInputChange;
  const onSettingChangeRef = useRef(onSettingChange);
  onSettingChangeRef.current = onSettingChange;
  const erExportRef = useRef<ErDiagramExportHandle | null>(null);
  const lastExternalInputRef = useRef(input.text);
  const resetRef = useRef<() => void>(() => {});
  resetRef.current = () => {
    const emptySchema: MockSchema = {
      seed: schemaRef.current.seed || "mock-2026",
      tables: [],
    };
    schemaRef.current = emptySchema;
    lastExternalInputRef.current = "";
    setSchema(emptySchema);
    setSelectedTableId("");
    setRenamingTableId(null);
    setRenameDraft("");
    setPreviewSearch("");
    setPreviewPage(1);
    setCopiedExport(false);
    setShowNewTablePopover(false);
    setActiveTab("schema");
    onInputChangeRef.current({ ...inputRef.current, files: [], text: "" });
  };

  // Respond when an example/preset is chosen from the top toolbar or ToolPage's Undo restores props.input.text
  useEffect(() => {
    if (input.text === lastExternalInputRef.current) return;
    lastExternalInputRef.current = input.text;
    const trimmed = input.text.trim();
    if (!trimmed) return;
    const resolved = resolveInitialSchema(trimmed, settings.seed ?? schemaRef.current.seed);
    schemaRef.current = resolved;
    setSchema(resolved);
    setSelectedTableId(resolved.tables[0]?.id ?? "");
    setPreviewPage(1);
    setPreviewSearch("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input.text]);

  function commitSchema(updater: (prev: MockSchema) => MockSchema) {
    const next = updater(schemaRef.current);
    schemaRef.current = next;
    setSchema(next);
    const serialized = JSON.stringify(next, null, 2);
    lastExternalInputRef.current = serialized;
    onInputChangeRef.current({ ...inputRef.current, text: serialized });
  }

  const activeTable: TableSpec | undefined = schema.tables.find((t) => t.id === selectedTableId) ?? schema.tables[0];

  // Generate deterministic dataset
  const dataset = useMemo(() => {
    void regenNonce;
    return generateDataset(schema);
  }, [schema, regenNonce]);

  const activeGeneratedTable = useMemo(
    () =>
      dataset.tables.find((t) => t.tableId === activeTable?.id) ??
      dataset.tables.find((t) => t.tableName === activeTable?.name) ??
      dataset.tables[0],
    [dataset.tables, activeTable],
  );

  // Single-table export formats always target the chosen table; multi-table formats support All or a specific table
  const isMultiTableExportFormat = exportFormat === "json" || exportFormat === "sql" || exportFormat === "typescript";
  const effectiveExportScope: ExportScope =
    exportFormat === "sqlite" ? "all" : isMultiTableExportFormat && schema.tables.length > 1 ? exportScope : "selected";

  // Export preview (capped per table for snappy syntax-highlighted rendering)
  const exportPreview = useMemo(() => {
    if (activeTab !== "export" || schema.tables.length === 0) return null;
    return exportDataset(dataset, schema, {
      format: exportFormat,
      dialect: sqlDialect,
      scope: effectiveExportScope,
      selectedTableName: activeTable?.name,
      prettyJson,
      maxRowsPerTable: EXPORT_PREVIEW_ROW_CAP,
    });
  }, [activeTab, dataset, schema, exportFormat, sqlDialect, effectiveExportScope, activeTable?.name, prettyJson]);

  const erSchema = useMemo(() => mockSchemaToErSchema(schema), [schema]);

  const isLiveApiActive = Boolean(
    saveContext?.isAuthenticated &&
    saveContext?.activeSave &&
    !saveContext.activeSave.isAnonymous &&
    saveContext.activeSave.slug,
  );

  const mobileDock = useMobileWorkbench();
  const isMobileDock = Boolean(mobileDock?.isMobile);
  const setMobileFabAction = mobileDock?.setFabAction;
  const hasTables = schema.tables.length > 0;

  const regenerateRef = useRef<() => void>(() => {});
  regenerateRef.current = () => {
    const nextSeed = createRandomSeed();
    commitSchema((prev) => ({ ...prev, seed: nextSeed }));
    onSettingChangeRef.current("seed", nextSeed);
    setRegenNonce((n) => n + 1);
    toast.success(`Regenerated with seed "${nextSeed}"`);
  };

  useEffect(() => {
    if (!isMobileDock || !setMobileFabAction) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (!hasTables) {
        setMobileFabAction(null);
        return;
      }
      setMobileFabAction({
        kind: "regenerate",
        label: "Regenerate dataset",
        onAction: () => regenerateRef.current(),
      });
    });
    return () => {
      cancelled = true;
      setMobileFabAction(null);
    };
  }, [hasTables, isMobileDock, lifecycle, setMobileFabAction]);

  // Register top workbench toolbar actions & live status telemetry (single Presets dropdown + Import Schema + Regenerate + Reset)
  useEffect(() => {
    const isEmpty = schema.tables.length === 0;
    const tableWord = schema.tables.length === 1 ? "table" : "tables";
    const seedDisplay = schema.seed.trim() || "default";
    const summaryText = isEmpty
      ? "No tables yet — create a table, import a schema, or pick a preset"
      : `${schema.tables.length} ${tableWord} · ${dataset.totalRows.toLocaleString()} rows · seed ${seedDisplay}`;
    const exportStatusMeta =
      activeTab === "export" && exportPreview ? (
        <span className="inline-flex items-center gap-2 font-mono text-xs tabular-nums">
          {exportFormat === "sqlite" ? (
            <span>DDL + sample preview · Download builds all {dataset.totalRows.toLocaleString()} rows (.sqlite)</span>
          ) : exportPreview.truncated ? (
            <span>
              Preview capped at {EXPORT_PREVIEW_ROW_CAP}/tbl ({exportPreview.previewRowsShown.toLocaleString()} shown) ·
              Full export: {exportPreview.totalRows.toLocaleString()} rows
            </span>
          ) : (
            <span>
              {exportPreview.fileName} · {exportPreview.totalRows.toLocaleString()} rows · {dataset.durationMs} ms
            </span>
          )}
        </span>
      ) : null;

    onToolbarActionsChange?.({
      primaryActionInWorkspace: true,
      exampleLabel: "Presets",
      onExample: () => {
        setPreviewSearch("");
        setPreviewPage(1);
      },
      onReset: () => resetRef.current(),
      mobileOverflowActions: [
        {
          id: "import-schema",
          label: "Import Schema",
          icon: <FileUp aria-hidden="true" className="size-3.5" />,
          onSelect: () => setImportOpen(true),
        },
      ],
      afterExample: (
        <>
          <Button
            className="hidden md:inline-flex"
            onClick={() => setImportOpen(true)}
            size="xs"
            type="button"
            variant="outline"
          >
            <FileUp aria-hidden="true" className="size-3.5" />
            Import Schema
          </Button>
          <TooltipProvider delayDuration={250}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex" tabIndex={isEmpty ? 0 : undefined}>
                  <Button
                    aria-label="Regenerate dataset with a new seed"
                    disabled={isEmpty}
                    onClick={() => regenerateRef.current()}
                    size="xs"
                    type="button"
                    variant={
                      activeTab === "export" || activeTab === "api" || activeTab === "er" || isEmpty
                        ? "outline"
                        : "default"
                    }
                  >
                    <RefreshCw aria-hidden="true" className="size-3.5" />
                    Regenerate
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {isEmpty ? "Create or import a table first" : "Generate fresh data with a new seed"}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </>
      ),
      status: summaryText,
      statusMeta: isEmpty ? (
        <span className="font-mono text-xs tabular-nums">0 tables · 0 rows</span>
      ) : (
        (exportStatusMeta ??
        (lifecycle === "completed" ? (
          <span className="inline-flex items-center gap-2 font-mono text-xs tabular-nums">
            {activeTable ? (
              <>
                <span>
                  {activeTable.name} ({activeTable.columns.length} cols)
                </span>
                <span aria-hidden="true" className="text-border">
                  ·
                </span>
              </>
            ) : null}
            <span>{dataset.durationMs} ms</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-2 font-mono text-xs tabular-nums">
            <span>{summaryText}</span>
            <span aria-hidden="true" className="text-border">
              ·
            </span>
            <span>{dataset.durationMs} ms</span>
          </span>
        )))
      ),
    });
    return () => {
      onToolbarActionsChange?.(null);
    };
  }, [
    activeTab,
    activeTable?.columns.length,
    activeTable?.name,
    dataset.durationMs,
    dataset.totalRows,
    exportFormat,
    exportPreview?.fileName,
    exportPreview?.previewRowsShown,
    exportPreview?.totalRows,
    exportPreview?.truncated,
    lifecycle,
    onToolbarActionsChange,
    schema.seed,
    schema.tables.length,
  ]);

  // Available foreign-key target columns from OTHER tables
  const fkTargetOptions = useMemo(() => {
    const list: { value: string; label: string }[] = [];
    for (const tbl of schema.tables) {
      if (tbl.id === activeTable?.id) continue;
      for (const col of tbl.columns) {
        const value = `${tbl.name}.${col.name}`;
        list.push({ value, label: value });
      }
    }
    return list;
  }, [schema.tables, activeTable?.id]);

  // All foreign-key relations across the schema for the sidebar Relations panel
  const foreignKeyRelations = useMemo(() => {
    const rels: {
      id: string;
      fromTableId: string;
      fromTable: string;
      fromColumn: string;
      toTableId: string | null;
      toTable: string;
      toColumn: string;
      distribution: ForeignKeyDistribution;
    }[] = [];
    for (const tbl of schema.tables) {
      for (const col of tbl.columns) {
        if (col.generator !== "foreign_key") continue;
        const parsed = parseFkTarget(col.options, col.fkDistribution);
        if (!parsed) continue;
        const targetTbl = schema.tables.find(
          (candidate) => candidate.name.toLowerCase() === parsed.table.toLowerCase(),
        );
        rels.push({
          id: `${tbl.id}:${col.id}`,
          fromTableId: tbl.id,
          fromTable: tbl.name,
          fromColumn: col.name,
          toTableId: targetTbl?.id ?? null,
          toTable: targetTbl?.name ?? parsed.table,
          toColumn: parsed.column,
          distribution: parsed.distribution,
        });
      }
    }
    return rels;
  }, [schema.tables]);

  // Filtered & paginated preview rows
  const filteredPreviewRows = useMemo(() => {
    if (!activeGeneratedTable) return [];
    const q = previewSearch.trim().toLowerCase();
    if (!q) return activeGeneratedTable.rows;
    const cols = activeGeneratedTable.columns;
    return activeGeneratedTable.rows.filter((row) => {
      for (let i = 0; i < cols.length; i++) {
        const val = row[cols[i].name];
        if (val !== null && val !== undefined && String(val).toLowerCase().includes(q)) {
          return true;
        }
      }
      return false;
    });
  }, [activeGeneratedTable, previewSearch]);

  const totalPreviewPages = Math.max(1, Math.ceil(filteredPreviewRows.length / previewPageSize));
  const safePreviewPage = Math.min(previewPage, totalPreviewPages);
  const pageStartIdx = (safePreviewPage - 1) * previewPageSize;
  const visiblePreviewRows = useMemo(
    () => filteredPreviewRows.slice(pageStartIdx, pageStartIdx + previewPageSize),
    [filteredPreviewRows, pageStartIdx, previewPageSize],
  );

  // Live import schema preview inside modal
  const importOutcome = useMemo(() => {
    if (!importOpen) return null;
    return importSchemaFromSource(importSource, importFormat);
  }, [importOpen, importSource, importFormat]);

  const importEditorLanguage =
    importFormat === "auto" ? (importOutcome?.ok ? importOutcome.format : "sql") : importFormat;

  // ---------------------------------------------------------------------------
  // Schema mutations
  // ---------------------------------------------------------------------------

  function handlePreviewPresetInImport(presetId: PresetId) {
    const preset = getPresetById(presetId);
    const { ordered } = topologicalSortTables(preset.schema.tables);
    const ddl = ordered.map((tbl) => buildCreateTableSql(tbl, preset.schema.tables, "postgresql")).join("\n\n");
    setImportFormat("sql");
    setImportSource(ddl);
    setActiveImportPresetId(preset.id);
  }

  // Foreign key reference targets for the New table popover (PK/unique columns first)
  const newTableFkOptions = useMemo(() => {
    const list: { readonly value: string; readonly label: string }[] = [];
    for (const tbl of schema.tables) {
      const sortedCols = [...tbl.columns].sort((a, b) => Number(Boolean(b.primaryKey)) - Number(Boolean(a.primaryKey)));
      for (const col of sortedCols) {
        if (col.primaryKey || col.unique) {
          const value = `${tbl.name}.${col.name}`;
          list.push({ value, label: value });
        }
      }
    }
    return list;
  }, [schema.tables]);

  function updateDraftColumn(id: string, patch: Partial<DraftColumnRow>) {
    setNewTableColumns((prev) =>
      prev.map((col) => {
        if (col.id !== id) return col;
        const next = { ...col, ...patch };
        if (next.primaryKey) {
          next.notNull = true;
          next.unique = true;
        }
        return next;
      }),
    );
  }

  function removeDraftColumn(id: string) {
    setNewTableColumns((prev) => (prev.length <= 1 ? prev : prev.filter((col) => col.id !== id)));
  }

  function addDraftTimestamps() {
    setNewTableColumns((prev) => {
      const existing = new Set(prev.map((c) => c.name.trim().toLowerCase()));
      const additions: DraftColumnRow[] = [];
      if (!existing.has("created_at")) {
        additions.push(
          createDraftColumn({
            name: "created_at",
            generator: "datetime",
            options: "2024-01-01..2026-12-31",
            notNull: true,
          }),
        );
      }
      if (!existing.has("updated_at")) {
        additions.push(
          createDraftColumn({
            name: "updated_at",
            generator: "datetime",
            options: "2024-01-01..2026-12-31",
            notNull: true,
          }),
        );
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  }

  function handleCreateTable() {
    const rawTrimmed = newTableName.trim();
    if (!rawTrimmed) {
      toast.error("Enter a table name first.");
      return;
    }
    const cleanName = sanitizeIdentifier(rawTrimmed, "table");
    if (schema.tables.some((t) => t.name.toLowerCase() === cleanName.toLowerCase())) {
      toast.error(`Table "${cleanName}" already exists.`);
      return;
    }

    const columns: ColumnSpec[] = [];
    const seenCols = new Set<string>();

    for (const row of newTableColumns) {
      const rawCol = row.name.trim();
      if (!rawCol) continue;
      const cleanCol = sanitizeIdentifier(rawCol, `col_${columns.length + 1}`);
      const lower = cleanCol.toLowerCase();
      if (seenCols.has(lower)) {
        toast.error(`Duplicate column name "${cleanCol}" in "${cleanName}".`);
        return;
      }
      seenCols.add(lower);

      const isFk = Boolean(row.references) || row.generator === "foreign_key";
      const generator: GeneratorKind = isFk ? "foreign_key" : row.generator;
      columns.push({
        id: makeUid("col"),
        name: cleanCol,
        generator,
        options: isFk ? row.references || row.options : row.options,
        ...(isFk ? { fkDistribution: row.fkDistribution } : {}),
        nullPercent: row.primaryKey || row.notNull ? 0 : 15,
        unique: row.primaryKey || row.unique,
        ...(row.primaryKey ? { primaryKey: true } : {}),
      });
    }

    if (columns.length === 0) {
      toast.error("Add at least one column with a name.");
      return;
    }

    const newTable: TableSpec = {
      id: makeUid("tbl"),
      name: cleanName,
      rowCount: clampRowCount(newTableRowCount),
      columns,
    };

    commitSchema((prev) => ({ ...prev, tables: [...prev.tables, newTable] }));
    setSelectedTableId(newTable.id);
    setActiveTab("schema");
    setPreviewPage(1);
    setShowNewTablePopover(false);
    setNewTableName("");
    setNewTableRowCount(50);
    setNewTableColumns(createInitialDraftColumns());
    toast.success(`Added table "${cleanName}" (${columns.length} ${columns.length === 1 ? "column" : "columns"})`);
  }

  function handleDuplicateTable(tableId: string) {
    const source = schema.tables.find((t) => t.id === tableId);
    if (!source) return;
    const copyName = nextUniqueName(
      `${source.name}_copy`,
      schema.tables.map((t) => t.name),
    );
    const dup: TableSpec = {
      ...source,
      id: makeUid("tbl"),
      name: copyName,
      columns: source.columns.map((col) => ({ ...col, id: makeUid("col") })),
    };
    commitSchema((prev) => ({ ...prev, tables: [...prev.tables, dup] }));
    setSelectedTableId(dup.id);
  }

  function handleDeleteTable(tableId: string) {
    if (schema.tables.length <= 1) return;
    const idx = schema.tables.findIndex((t) => t.id === tableId);
    const remaining = schema.tables.filter((t) => t.id !== tableId);
    commitSchema((prev) => ({ ...prev, tables: remaining }));
    if (selectedTableId === tableId) {
      const nextTable = remaining[Math.max(0, idx - 1)] ?? remaining[0];
      setSelectedTableId(nextTable?.id ?? "");
    }
  }

  function handleRenameTable(tableId: string, rawName: string) {
    const oldTable = schema.tables.find((t) => t.id === tableId);
    if (!oldTable) return;
    const cleaned = sanitizeIdentifier(rawName, oldTable.name);
    if (cleaned === oldTable.name) {
      setRenamingTableId(null);
      return;
    }
    const uniqueName = nextUniqueName(
      cleaned,
      schema.tables.filter((t) => t.id !== tableId).map((t) => t.name),
    );
    commitSchema((prev) => ({
      ...prev,
      tables: prev.tables.map((tbl) => {
        if (tbl.id === tableId) {
          return { ...tbl, name: uniqueName };
        }
        // Keep FK references pointing at the renamed table valid
        return {
          ...tbl,
          columns: tbl.columns.map((col) => {
            if (col.generator !== "foreign_key") return col;
            const target = parseFkTarget(col.options, col.fkDistribution);
            if (!target || target.table.toLowerCase() !== oldTable.name.toLowerCase()) return col;
            return { ...col, options: `${uniqueName}.${target.column}` };
          }),
        };
      }),
    }));
    setRenamingTableId(null);
  }

  function updateActiveTable(updater: (table: TableSpec) => TableSpec) {
    if (!activeTable) return;
    commitSchema((prev) => ({
      ...prev,
      tables: prev.tables.map((tbl) => (tbl.id === activeTable.id ? updater(tbl) : tbl)),
    }));
  }

  function handleAddColumn() {
    if (!activeTable) return;
    const colName = nextUniqueName(
      "field",
      activeTable.columns.map((c) => c.name),
    );
    const newCol: ColumnSpec = {
      id: makeUid("col"),
      name: colName,
      generator: "full_name",
      options: "",
      nullPercent: 0,
      unique: false,
    };
    updateActiveTable((tbl) => ({ ...tbl, columns: [...tbl.columns, newCol] }));
  }

  function handleUpdateColumn(colId: string, patch: Partial<ColumnSpec>) {
    updateActiveTable((tbl) => ({
      ...tbl,
      columns: tbl.columns.map((col) => (col.id === colId ? { ...col, ...patch } : col)),
    }));
  }

  function handleChangeGenerator(col: ColumnSpec, nextGen: GeneratorKind) {
    const meta = GENERATOR_MAP[nextGen];
    let nextOptions = meta.defaultOptions;
    let nextFkDist = col.fkDistribution;
    if (nextGen === "foreign_key") {
      nextOptions = fkTargetOptions[0]?.value ?? "";
      nextFkDist = "uniform";
    }
    handleUpdateColumn(col.id, {
      generator: nextGen,
      options: nextOptions,
      fkDistribution: nextFkDist,
    });
  }

  function handleMoveColumn(index: number, direction: -1 | 1) {
    if (!activeTable) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= activeTable.columns.length) return;
    updateActiveTable((tbl) => {
      const next = [...tbl.columns];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return { ...tbl, columns: next };
    });
  }

  function handleDeleteColumn(colId: string) {
    if (!activeTable || activeTable.columns.length <= 1) return;
    updateActiveTable((tbl) => ({
      ...tbl,
      columns: tbl.columns.filter((c) => c.id !== colId),
    }));
  }

  function handleRandomizeSeed() {
    const nextSeed = createRandomSeed();
    commitSchema((prev) => ({ ...prev, seed: nextSeed }));
    onSettingChangeRef.current("seed", nextSeed);
    setRegenNonce((n) => n + 1);
  }

  // ---------------------------------------------------------------------------
  // Import Schema action
  // ---------------------------------------------------------------------------

  function handleApplyImport(mode: "replace" | "append") {
    if (!importOutcome || !importOutcome.ok) return;
    if (mode === "replace") {
      commitSchema((prev) => ({
        seed: prev.seed,
        tables: importOutcome.tables,
      }));
      setSelectedTableId(importOutcome.tables[0]?.id ?? "");
    } else {
      const existingNames = schema.tables.map((t) => t.name);
      const renamedTables: TableSpec[] = [];
      for (const tbl of importOutcome.tables) {
        const uniqueName = nextUniqueName(tbl.name, [...existingNames, ...renamedTables.map((r) => r.name)]);
        renamedTables.push({
          ...tbl,
          id: makeUid("tbl"),
          name: uniqueName,
          columns: tbl.columns.map((c) => ({ ...c, id: makeUid("col") })),
        });
      }
      commitSchema((prev) => ({
        ...prev,
        tables: [...prev.tables, ...renamedTables],
      }));
      setSelectedTableId(renamedTables[0]?.id ?? selectedTableId);
    }
    setPreviewPage(1);
    setImportOpen(false);
    setActiveTab("schema");
    toast.success(
      `Imported ${importOutcome.tables.length} ${importOutcome.tables.length === 1 ? "table" : "tables"} from ${importOutcome.format.toUpperCase()}`,
    );
  }

  // ---------------------------------------------------------------------------
  // Copy & Download actions (always full dataset, never capped)
  // ---------------------------------------------------------------------------

  async function handleCopyExport() {
    if (schema.tables.length === 0) return;
    try {
      const full = exportDataset(dataset, schema, {
        format: exportFormat,
        dialect: sqlDialect,
        scope: effectiveExportScope,
        selectedTableName: activeTable?.name,
        prettyJson,
      });
      await navigator.clipboard.writeText(full.content);
      setCopiedExport(true);
      setTimeout(() => setCopiedExport(false), 1800);
      toast.success(`Copied ${full.totalRows.toLocaleString()} rows (${exportFormat.toUpperCase()})`);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  async function handleDownloadExport() {
    if (schema.tables.length === 0) return;
    if (exportFormat === "sqlite") {
      setBuildingSqlite(true);
      try {
        const built = await buildSqliteDatabaseBytes(dataset, schema);
        const blob = new Blob([built.bytes.buffer as ArrayBuffer], { type: "application/x-sqlite3" });
        const url = URL.createObjectURL(blob);
        try {
          const link = document.createElement("a");
          link.href = url;
          link.download = `${schema.tables.length === 1 ? schema.tables[0].name : "mock-dataset"}.sqlite`;
          document.body.appendChild(link);
          link.click();
          link.remove();
        } finally {
          URL.revokeObjectURL(url);
        }
        toast.success(
          `Downloaded SQLite database (${formatBytes(built.bytes.byteLength)}, ${built.totalRows.toLocaleString()} rows, ${built.foreignKeyViolations === 0 ? "FK verified" : `${built.foreignKeyViolations} FK warnings`})`,
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to build SQLite database.");
      } finally {
        setBuildingSqlite(false);
      }
      return;
    }

    const full = exportDataset(dataset, schema, {
      format: exportFormat,
      dialect: sqlDialect,
      scope: effectiveExportScope,
      selectedTableName: activeTable?.name,
      prettyJson,
    });
    downloadResultContent(full.content, full.fileName, full.mimeType);
    toast.success(`Downloaded ${full.fileName} (${full.totalRows.toLocaleString()} rows)`);
  }

  function handleOpenTableFromEr(tableName: string) {
    const found = schema.tables.find((t) => t.name.toLowerCase() === tableName.toLowerCase());
    if (!found) return;
    setSelectedTableId(found.id);
    setPreviewPage(1);
    setActiveTab("schema");
  }

  function handleExportErSvg() {
    const handle = erExportRef.current;
    if (!handle) return;
    const svg = handle.renderSvg();
    downloadResultContent(svg, "mock-schema-er.svg", "image/svg+xml;charset=utf-8");
    toast.success("Downloaded ER diagram SVG");
  }

  async function handleExportErPng() {
    const handle = erExportRef.current;
    if (!handle) return;
    try {
      const blob = await handle.renderPngBlob();
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = "mock-schema-er.png";
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        URL.revokeObjectURL(url);
      }
      toast.success("Downloaded ER diagram PNG");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not export ER diagram PNG.");
    }
  }

  const activeTabActions =
    activeTab === "schema" && activeTable ? (
      <div className="flex w-full items-center gap-1.5 md:w-auto">
        <div className="min-w-0 flex-1 md:w-[150px] md:flex-none">
          <Input
            aria-label="Active table name"
            code
            leadingIcon={<Table2 className="size-3.5" />}
            onBlur={(event) => handleRenameTable(activeTable.id, event.currentTarget.value)}
            onChange={(event) => {
              const nextVal = event.currentTarget.value;
              updateActiveTable((tbl) => ({ ...tbl, name: nextVal }));
            }}
            size="xs"
            value={activeTable.name}
          />
        </div>
        <Button className="shrink-0" onClick={handleAddColumn} size="xs" type="button" variant="outline">
          <Plus aria-hidden="true" className="size-3.5" />
          Add Column
        </Button>
      </div>
    ) : activeTab === "preview" && activeGeneratedTable ? (
      <div className="flex w-full flex-wrap items-center gap-1.5 md:w-auto md:flex-nowrap">
        <div className="relative min-w-[140px] flex-1 md:w-44 md:flex-none @2xl:w-56">
          <Input
            aria-label="Search generated rows"
            leadingIcon={<Search className="size-3.5" />}
            onChange={(event) => {
              setPreviewSearch(event.currentTarget.value);
              setPreviewPage(1);
            }}
            placeholder={`Search ${activeGeneratedTable.tableName}…`}
            size="xs"
            value={previewSearch}
          />
          {previewSearch ? (
            <Button
              aria-label="Clear search"
              className="absolute top-1 right-1 !size-6 !min-h-6 !p-0"
              onClick={() => {
                setPreviewSearch("");
                setPreviewPage(1);
              }}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" className="size-3" />
            </Button>
          ) : null}
        </div>
        {previewSearch ? (
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
            {filteredPreviewRows.length.toLocaleString()}/{activeGeneratedTable.rows.length.toLocaleString()}
          </span>
        ) : null}
        <div className="w-[98px] shrink-0">
          <Select
            aria-label="Rows per page"
            onChange={(event) => {
              setPreviewPageSize(Number.parseInt(event.currentTarget.value, 10) || 50);
              setPreviewPage(1);
            }}
            size="xs"
            value={String(previewPageSize)}
          >
            {PREVIEW_PAGE_SIZES.map((sz) => (
              <option key={sz} value={String(sz)}>
                {sz} / page
              </option>
            ))}
          </Select>
        </div>
        <Popover.Root>
          <Popover.Trigger asChild>
            <Button size="xs" type="button" variant="outline">
              <BarChart3 aria-hidden="true" className="size-3.5" />
              Stats
            </Button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              align="end"
              className="z-50 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-md outline-none"
              collisionPadding={16}
              sideOffset={8}
            >
              <div className="flex items-center justify-between border-b border-border bg-muted/30 px-3 py-2">
                <span className="truncate text-xs font-semibold text-foreground">
                  Column Stats · <span className="font-mono">{activeGeneratedTable.tableName}</span>
                </span>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {activeGeneratedTable.rows.length.toLocaleString()} rows
                </span>
              </div>
              <div className="max-h-72 divide-y divide-border overflow-y-auto">
                {activeGeneratedTable.stats.map((stat) => (
                  <div className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs" key={stat.columnName}>
                    <span className="truncate font-mono font-medium text-foreground">{stat.columnName}</span>
                    <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                      <span className="text-muted-foreground">{stat.nonNullPercent}% non-null</span>
                      <span aria-hidden="true" className="text-border">
                        ·
                      </span>
                      <span className="text-primary">{stat.uniqueCount.toLocaleString()} unique</span>
                    </span>
                  </div>
                ))}
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    ) : activeTab === "er" && schema.tables.length > 0 ? (
      <div className="flex items-center gap-1.5">
        <Button onClick={handleExportErSvg} size="xs" type="button" variant="outline">
          <Download aria-hidden="true" className="size-3.5" />
          Export SVG
        </Button>
        <Button onClick={() => void handleExportErPng()} size="xs" type="button" variant="default">
          <Download aria-hidden="true" className="size-3.5" />
          Export PNG
        </Button>
      </div>
    ) : activeTab === "export" && exportPreview ? (
      <div className="flex w-full flex-wrap items-center gap-1.5 md:w-auto md:flex-nowrap md:gap-1">
        <div className="w-[98px] shrink-0">
          <Select
            aria-label="Export format"
            onChange={(event) => setExportFormat(event.currentTarget.value as ExportFormat)}
            size="xs"
            value={exportFormat}
          >
            {EXPORT_FORMATS.map((fmt) => (
              <option key={fmt.id} value={fmt.id}>
                {fmt.label}
              </option>
            ))}
          </Select>
        </div>

        {exportFormat !== "sqlite" && schema.tables.length > 0 ? (
          <div className="w-[100px] shrink-0">
            <Select
              aria-label="Export table"
              onChange={(event) => {
                const nextVal = event.currentTarget.value;
                if (nextVal === "__all__") {
                  setExportScope("all");
                } else {
                  setExportScope("selected");
                  setSelectedTableId(nextVal);
                  setPreviewPage(1);
                }
              }}
              size="xs"
              value={
                isMultiTableExportFormat && exportScope === "all" && schema.tables.length > 1
                  ? "__all__"
                  : (activeTable?.id ?? "")
              }
            >
              {isMultiTableExportFormat && schema.tables.length > 1 ? (
                <option value="__all__">All ({schema.tables.length})</option>
              ) : null}
              {schema.tables.map((tbl) => (
                <option key={tbl.id} value={tbl.id}>
                  {tbl.name}
                </option>
              ))}
            </Select>
          </div>
        ) : null}

        {exportFormat === "sql" ? (
          <div className="w-[94px] shrink-0">
            <Select
              aria-label="SQL dialect"
              onChange={(event) => setSqlDialect(event.currentTarget.value as SqlDialect)}
              size="xs"
              value={sqlDialect}
            >
              <option value="postgresql">PostgreSQL</option>
              <option value="sqlite">SQLite</option>
              <option value="mysql">MySQL</option>
            </Select>
          </div>
        ) : null}

        {exportFormat === "json" ? (
          <div className="w-[92px] shrink-0">
            <Select
              aria-label="JSON formatting"
              onChange={(event) => setPrettyJson(event.currentTarget.value === "pretty")}
              size="xs"
              value={prettyJson ? "pretty" : "compact"}
            >
              <option value="pretty">Pretty</option>
              <option value="compact">Compact</option>
            </Select>
          </div>
        ) : null}

        {exportFormat !== "sqlite" ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Copy output"
                onClick={() => void handleCopyExport()}
                size="icon-xs"
                type="button"
                variant="outline"
              >
                {copiedExport ? (
                  <Check aria-hidden="true" className="size-3.5 text-success" />
                ) : (
                  <Copy aria-hidden="true" className="size-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{copiedExport ? "Copied!" : "Copy output"}</TooltipContent>
          </Tooltip>
        ) : null}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              disabled={buildingSqlite}
              onClick={() => void handleDownloadExport()}
              size="xs"
              type="button"
              variant="default"
            >
              {buildingSqlite ? (
                <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <Download aria-hidden="true" className="size-3.5" />
              )}
              {exportFormat === "sqlite" && buildingSqlite ? "Building…" : "Download"}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            Download{" "}
            {exportFormat === "sqlite"
              ? `${schema.tables.length === 1 ? schema.tables[0].name : "mock-dataset"}.sqlite`
              : exportPreview.fileName}{" "}
            ({exportPreview.totalRows.toLocaleString()} rows)
          </TooltipContent>
        </Tooltip>
      </div>
    ) : null;

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex h-full min-h-0 w-full flex-col bg-card text-foreground">
        <SplitStack
          className="min-h-0 flex-1"
          collapsible
          collapseLabel="Tables & Settings"
          collapseSide="secondary"
          defaultSize={78}
          maxSize={85}
          minSize={68}
          mobileSheetKind="sidebar"
          storageKey="canopy:mock-data-split-v2"
        >
          {/* Left Primary Workspace */}
          <Tabs
            className="flex h-full min-h-0 min-w-0 flex-col gap-0"
            onValueChange={(value) => setActiveTab(value as StudioTab)}
            value={activeTab}
          >
            <WorkspacePanelHeader
              className="gap-1.5 px-2.5 py-0"
              actions={activeTabActions ? <div className="hidden items-center md:flex">{activeTabActions}</div> : null}
            >
              <TabsList
                className="w-full max-w-full shrink-0 gap-1.5 border-b-0 md:w-fit @[880px]:gap-2.5"
                variant="line"
              >
                <TabsTrigger
                  className="h-[44px] flex-none gap-1.5 px-2 py-0 text-xs md:h-[50px] @[880px]:px-2.5"
                  value="schema"
                >
                  <Columns3 aria-hidden="true" className="size-3.5" />
                  Schema
                </TabsTrigger>
                <TabsTrigger
                  className="h-[44px] flex-none gap-1.5 px-2 py-0 text-xs md:h-[50px] @[880px]:px-2.5"
                  value="preview"
                >
                  <Table2 aria-hidden="true" className="size-3.5" />
                  Preview
                  {activeGeneratedTable ? (
                    <Badge
                      className={
                        activeTab === "export"
                          ? "ml-1 hidden rounded-md px-1 py-0 font-mono text-[10px] @[860px]:inline-flex"
                          : "ml-1 rounded-md px-1 py-0 font-mono text-[10px]"
                      }
                      variant="secondary"
                    >
                      {activeGeneratedTable.rows.length.toLocaleString()}
                    </Badge>
                  ) : null}
                </TabsTrigger>
                <TabsTrigger
                  aria-label="Entity-Relationship diagram"
                  className="h-[44px] flex-none gap-1.5 px-2 py-0 text-xs md:h-[50px] @[880px]:px-2.5"
                  value="er"
                >
                  <Network aria-hidden="true" className="size-3.5" />
                  ER
                </TabsTrigger>
                <TabsTrigger
                  className="h-[44px] flex-none gap-1.5 px-2 py-0 text-xs md:h-[50px] @[880px]:px-2.5"
                  value="export"
                >
                  <Download aria-hidden="true" className="size-3.5" />
                  Export
                </TabsTrigger>
                <TabsTrigger
                  className="h-[44px] flex-none gap-1.5 px-2 py-0 text-xs md:h-[50px] @[880px]:px-2.5"
                  value="api"
                >
                  <Globe aria-hidden="true" className="size-3.5" />
                  Live API
                  {isLiveApiActive ? (
                    <span
                      aria-label="Live API active"
                      className="ml-0.5 inline-block size-1.5 rounded-[2px] bg-success"
                    />
                  ) : null}
                </TabsTrigger>
              </TabsList>
            </WorkspacePanelHeader>

            {/* Mobile-only contextual action strip below tabs so tabs never squish at 390px */}
            {activeTabActions ? (
              <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-muted/15 px-2.5 py-2 md:hidden">
                {activeTabActions}
              </div>
            ) : null}

            {/* Warnings banner if any FK or cycle warning exists */}
            {dataset.warnings.length > 0 ? (
              <div
                className="flex items-center gap-2 border-b border-border bg-status-warning-soft px-3 py-1.5 text-xs text-foreground"
                role="status"
              >
                <Info aria-hidden="true" className="size-3.5 shrink-0 text-status-warning" />
                <span className="truncate">{dataset.warnings[0]}</span>
                {dataset.warnings.length > 1 ? (
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    +{dataset.warnings.length - 1} more
                  </span>
                ) : null}
              </div>
            ) : null}

            {/* ================================================================= */}
            {/* EMPTY WORKSPACE STATE (0 tables)                                  */}
            {/* ================================================================= */}
            {schema.tables.length === 0 ? (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-6 text-center">
                <Empty className="mx-auto flex w-full max-w-md flex-none flex-col items-center justify-center border-0 bg-transparent p-0 text-center">
                  <EmptyHeader className="flex w-full max-w-md flex-col items-center justify-center gap-2.5 text-center">
                    <EmptyMedia className="mb-0 size-11 rounded-lg bg-accent text-primary">
                      <Database aria-hidden="true" className="size-5" />
                    </EmptyMedia>
                    <EmptyTitle className="text-center font-heading text-base font-semibold text-foreground">
                      Start with an empty workspace
                    </EmptyTitle>
                    <EmptyDescription className="text-center text-xs leading-relaxed text-muted-foreground">
                      Create a table from scratch, import SQL DDL, Prisma models, or JSON, or pick a starter schema from{" "}
                      <Strong className="text-foreground">Presets</Strong> above.
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent className="flex w-full max-w-md flex-row flex-wrap items-center justify-center gap-2">
                    <Button
                      onClick={() => {
                        if (isMobileDock) {
                          mobileDock?.openSheet("sidebar");
                        }
                        setShowNewTablePopover(true);
                      }}
                      size="sm"
                      type="button"
                      variant="default"
                    >
                      <Plus aria-hidden="true" className="size-3.5" />
                      Create table
                    </Button>
                    <Button onClick={() => setImportOpen(true)} size="sm" type="button" variant="outline">
                      <FileUp aria-hidden="true" className="size-3.5" />
                      Import Schema
                    </Button>
                  </EmptyContent>
                </Empty>
              </div>
            ) : null}

            {/* ================================================================= */}
            {/* TAB 1: SCHEMA                                                     */}
            {/* ================================================================= */}
            {schema.tables.length > 0 && activeTab === "schema" && activeTable ? (
              <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
                {/* Dense flat column table on desktop; clean stacked cards on < md */}
                <div className="min-h-0 flex-1 overflow-auto">
                  <div className="min-w-0 md:min-w-[600px]">
                    <div className="sticky top-0 z-10 hidden items-center gap-1.5 border-b border-border bg-muted/35 py-2 pr-9 pl-3 text-[11px] font-semibold tracking-wide whitespace-nowrap text-muted-foreground uppercase md:grid md:grid-cols-[28px_minmax(100px,0.9fr)_minmax(168px,1.15fr)_minmax(160px,1.5fr)_56px_44px_32px] md:@[760px]:grid-cols-[28px_minmax(104px,0.85fr)_minmax(168px,1.1fr)_minmax(165px,1.35fr)_minmax(112px,0.85fr)_56px_44px_32px]">
                      <span aria-hidden="true" />
                      <span className="whitespace-nowrap">Column Name</span>
                      <span className="whitespace-nowrap">Generator</span>
                      <span className="whitespace-nowrap">Options</span>
                      <span className="hidden whitespace-nowrap @[760px]:block">Sample</span>
                      <span className="text-center whitespace-nowrap">Null %</span>
                      <span className="text-center whitespace-nowrap">Unique</span>
                      <span aria-hidden="true" />
                    </div>

                    <div className="space-y-2.5 p-2.5 md:space-y-0 md:divide-y md:divide-border md:p-0">
                      {activeTable.columns.map((col, idx) => {
                        const meta = GENERATOR_MAP[col.generator];
                        const parsedFk =
                          col.generator === "foreign_key" ? parseFkTarget(col.options, col.fkDistribution) : null;
                        const fkSelectValue = parsedFk ? `${parsedFk.table}.${parsedFk.column}` : col.options;
                        const fkDist: ForeignKeyDistribution =
                          parsedFk?.distribution ?? col.fkDistribution ?? "uniform";
                        const hasLeadingKeyIcon = Boolean(col.primaryKey || col.generator === "foreign_key");
                        const hasInteractiveOptions = col.generator === "foreign_key" || meta.hasOptions;
                        const sampleRow = activeGeneratedTable?.rows[0];
                        const sampleVal = sampleRow ? sampleRow[col.name] : undefined;
                        const sampleStr =
                          sampleVal === null || sampleVal === undefined || typeof sampleVal === "boolean"
                            ? ""
                            : String(sampleVal);

                        return (
                          <div
                            className="grid grid-cols-[28px_minmax(0,1fr)_minmax(0,1fr)_32px] items-center gap-x-2 gap-y-2.5 rounded-xl border border-border bg-card p-3 md:grid-cols-[28px_minmax(100px,0.9fr)_minmax(168px,1.15fr)_minmax(160px,1.5fr)_56px_44px_32px] md:gap-1.5 md:rounded-none md:border-0 md:bg-transparent md:py-1.5 md:pr-9 md:pl-3 md:hover:bg-muted/20 md:@[760px]:grid-cols-[28px_minmax(104px,0.85fr)_minmax(168px,1.1fr)_minmax(165px,1.35fr)_minmax(112px,0.85fr)_56px_44px_32px]"
                            key={col.id}
                          >
                            {/* Compact vertically stacked reorder micro-control */}
                            <div className="col-start-1 row-start-1 flex flex-col items-center justify-center gap-0 md:col-auto md:row-auto">
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <button
                                    aria-label={`Move ${col.name} up`}
                                    className="inline-flex size-4 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-25"
                                    disabled={idx === 0}
                                    onClick={() => handleMoveColumn(idx, -1)}
                                    type="button"
                                  >
                                    <ChevronUp aria-hidden="true" className="size-3" />
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent>Move up</TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <button
                                    aria-label={`Move ${col.name} down`}
                                    className="inline-flex size-4 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-25"
                                    disabled={idx === activeTable.columns.length - 1}
                                    onClick={() => handleMoveColumn(idx, 1)}
                                    type="button"
                                  >
                                    <ChevronDown aria-hidden="true" className="size-3" />
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent>Move down</TooltipContent>
                              </Tooltip>
                            </div>

                            {/* Column Name — key/FK icon inside Input so every row aligns on the exact same left edge */}
                            <div className="relative col-span-2 col-start-2 row-start-1 min-w-0 md:col-auto md:row-auto">
                              {col.primaryKey ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span
                                      className="absolute top-1/2 left-2 z-10 inline-flex -translate-y-1/2 items-center text-primary"
                                      tabIndex={0}
                                    >
                                      <KeyRound aria-hidden="true" className="size-3.5" />
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent>Primary key column</TooltipContent>
                                </Tooltip>
                              ) : col.generator === "foreign_key" ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span
                                      className="absolute top-1/2 left-2 z-10 inline-flex -translate-y-1/2 items-center text-primary"
                                      tabIndex={0}
                                    >
                                      <Link2 aria-hidden="true" className="size-3.5" />
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent>Foreign key column</TooltipContent>
                                </Tooltip>
                              ) : null}
                              <Input
                                aria-label={`Column name ${idx + 1}`}
                                className={hasLeadingKeyIcon ? "!pl-7" : undefined}
                                code
                                onChange={(event) => handleUpdateColumn(col.id, { name: event.currentTarget.value })}
                                onBlur={(event) =>
                                  handleUpdateColumn(col.id, {
                                    name: sanitizeIdentifier(event.currentTarget.value, `col_${idx + 1}`),
                                  })
                                }
                                size="xs"
                                value={col.name}
                              />
                            </div>

                            {/* Generator Select */}
                            <div className="col-span-4 min-w-0 md:col-auto">
                              <span className="mb-1 block text-[10px] font-semibold tracking-wide text-muted-foreground uppercase md:hidden">
                                Generator
                              </span>
                              <Select
                                aria-label={`Generator for ${col.name}`}
                                onChange={(event) =>
                                  handleChangeGenerator(col, event.currentTarget.value as GeneratorKind)
                                }
                                size="xs"
                                value={col.generator}
                              >
                                {GENERATOR_GROUPS.map((group) => (
                                  <optgroup key={group} label={group}>
                                    {GENERATOR_CATALOG.filter((g) => g.group === group).map((g) => (
                                      <option key={g.id} value={g.id}>
                                        {g.label}
                                      </option>
                                    ))}
                                  </optgroup>
                                ))}
                              </Select>
                            </div>

                            {/* Inline Options */}
                            <div
                              className={
                                hasInteractiveOptions ? "col-span-4 min-w-0 md:col-auto" : "hidden min-w-0 md:block"
                              }
                            >
                              {hasInteractiveOptions ? (
                                <span className="mb-1 block text-[10px] font-semibold tracking-wide text-muted-foreground uppercase md:hidden">
                                  {col.generator === "foreign_key" ? "Foreign key target" : "Options"}
                                </span>
                              ) : null}
                              {col.generator === "foreign_key" ? (
                                <div className="flex items-center gap-1">
                                  <div className="min-w-0 flex-1">
                                    <Select
                                      aria-label={`Foreign key target for ${col.name}`}
                                      onChange={(event) =>
                                        handleUpdateColumn(col.id, { options: event.currentTarget.value })
                                      }
                                      size="xs"
                                      value={fkSelectValue}
                                    >
                                      <option value="">Select parent column…</option>
                                      {fkSelectValue && !fkTargetOptions.some((opt) => opt.value === fkSelectValue) ? (
                                        <option value={fkSelectValue}>{fkSelectValue}</option>
                                      ) : null}
                                      {fkTargetOptions.map((opt) => (
                                        <option key={opt.value} value={opt.value}>
                                          {opt.label}
                                        </option>
                                      ))}
                                    </Select>
                                  </div>
                                  <div className="w-[78px] shrink-0">
                                    <Select
                                      aria-label={`Distribution for ${col.name}`}
                                      onChange={(event) =>
                                        handleUpdateColumn(col.id, {
                                          fkDistribution: event.currentTarget.value as ForeignKeyDistribution,
                                        })
                                      }
                                      size="xs"
                                      value={fkDist}
                                    >
                                      <option value="uniform">Uniform</option>
                                      <option value="zipf">Zipf</option>
                                    </Select>
                                  </div>
                                </div>
                              ) : meta.hasOptions ? (
                                <div className="flex items-center gap-1">
                                  <Input
                                    aria-label={`Options for ${col.name}`}
                                    code
                                    onChange={(event) =>
                                      handleUpdateColumn(col.id, { options: event.currentTarget.value })
                                    }
                                    placeholder={meta.optionsPlaceholder}
                                    size="xs"
                                    value={col.options}
                                  />
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span
                                        className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                                        tabIndex={0}
                                      >
                                        <Info aria-hidden="true" className="size-3.5" />
                                      </span>
                                    </TooltipTrigger>
                                    <TooltipContent className="max-w-xs">{meta.optionsHint}</TooltipContent>
                                  </Tooltip>
                                </div>
                              ) : (
                                <span className="block px-1 text-[11px] text-muted-foreground/60">Auto</span>
                              )}
                            </div>

                            {/* Live Sample Value (card footer on < md; progressive container column on desktop) */}
                            <div className="order-last col-span-4 flex min-w-0 items-center justify-between gap-2 border-t border-border/60 pt-2 md:order-none md:col-auto md:hidden md:border-0 md:pt-0 md:@[760px]:block">
                              <span className="shrink-0 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase md:hidden">
                                Sample
                              </span>
                              {sampleVal === null || sampleVal === undefined ? (
                                <span className="inline-block rounded-md bg-muted/45 px-2 py-1 font-mono text-[11px] italic text-muted-foreground/70">
                                  NULL
                                </span>
                              ) : typeof sampleVal === "boolean" ? (
                                <span
                                  className={`inline-block rounded-md px-2 py-1 font-mono text-[11px] font-medium ${
                                    sampleVal ? "bg-success-soft text-success" : "bg-muted/60 text-muted-foreground"
                                  }`}
                                >
                                  {sampleVal ? "true" : "false"}
                                </span>
                              ) : sampleStr.length > 14 ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span
                                      className="block min-w-0 truncate rounded-md bg-muted/45 px-2 py-1 font-mono text-[11px] text-muted-foreground"
                                      tabIndex={0}
                                    >
                                      {sampleStr}
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent className="max-w-sm break-all font-mono text-[11px] font-normal">
                                    {sampleStr}
                                  </TooltipContent>
                                </Tooltip>
                              ) : (
                                <span className="block min-w-0 truncate rounded-md bg-muted/45 px-2 py-1 font-mono text-[11px] text-muted-foreground">
                                  {sampleStr}
                                </span>
                              )}
                            </div>

                            {/* Null % */}
                            <div className="col-span-2 flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-2.5 py-1.5 md:col-auto md:block md:rounded-none md:border-0 md:bg-transparent md:p-0">
                              <span className="shrink-0 text-[11px] font-medium text-muted-foreground md:hidden">
                                Null %
                              </span>
                              <div className="w-14 shrink-0 md:w-full">
                                <Input
                                  aria-label={`Null percentage for ${col.name}`}
                                  className="!px-1.5 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                  code
                                  disabled={Boolean(col.primaryKey)}
                                  max={95}
                                  min={0}
                                  onChange={(event) => {
                                    const parsed = Number.parseInt(event.currentTarget.value, 10);
                                    handleUpdateColumn(col.id, {
                                      nullPercent: Number.isFinite(parsed) ? clampNullPercent(parsed) : 0,
                                    });
                                  }}
                                  size="xs"
                                  type="number"
                                  value={col.primaryKey ? 0 : col.nullPercent}
                                />
                              </div>
                            </div>

                            {/* Unique */}
                            <div className="col-span-2 flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-2.5 py-2 md:col-auto md:justify-center md:rounded-none md:border-0 md:bg-transparent md:p-0">
                              <span className="shrink-0 text-[11px] font-medium text-muted-foreground md:hidden">
                                {col.primaryKey ? "PK · Unique" : "Unique"}
                              </span>
                              <CheckboxControl
                                aria-label={`Enforce unique values for ${col.name}`}
                                checked={Boolean(col.unique || col.primaryKey)}
                                disabled={Boolean(col.primaryKey)}
                                onCheckedChange={(checked) => handleUpdateColumn(col.id, { unique: checked === true })}
                              />
                            </div>

                            {/* Delete column */}
                            <div className="col-start-4 row-start-1 flex items-center justify-end md:col-auto md:row-auto">
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    aria-label={`Delete column ${col.name}`}
                                    disabled={activeTable.columns.length <= 1}
                                    onClick={() => handleDeleteColumn(col.id)}
                                    size="icon-xs"
                                    type="button"
                                    variant="ghost"
                                  >
                                    <Trash2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>Delete column</TooltipContent>
                              </Tooltip>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* ================================================================= */}
            {/* TAB 2: PREVIEW                                                    */}
            {/* ================================================================= */}
            {activeTab === "preview" && activeGeneratedTable ? (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {/* Paginated Data Grid */}
                <div className="min-h-0 flex-1 overflow-auto">
                  <Table>
                    <TableHeader className="sticky top-0 z-10 bg-muted/40">
                      <TableRow>
                        <TableHead className="h-8 w-10 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
                          #
                        </TableHead>
                        {activeGeneratedTable.columns.map((col) => (
                          <TableHead className="h-8 px-2.5 py-1.5 font-mono text-[11px] whitespace-nowrap" key={col.id}>
                            <span className="inline-flex items-center gap-1">
                              {col.primaryKey ? <KeyRound aria-hidden="true" className="size-3 text-primary" /> : null}
                              {col.name}
                            </span>
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visiblePreviewRows.length === 0 ? (
                        <TableRow>
                          <TableCell
                            className="py-10 text-center text-xs text-muted-foreground"
                            colSpan={activeGeneratedTable.columns.length + 1}
                          >
                            No rows match &ldquo;{previewSearch}&rdquo;.
                          </TableCell>
                        </TableRow>
                      ) : (
                        visiblePreviewRows.map((row, idx) => {
                          const rowNum = pageStartIdx + idx + 1;
                          return (
                            <TableRow className="hover:bg-muted/25" key={rowNum}>
                              <TableCell className="px-2.5 py-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                                {rowNum}
                              </TableCell>
                              {activeGeneratedTable.columns.map((col) => {
                                const val = row[col.name];
                                const strVal =
                                  val === null || val === undefined || typeof val === "boolean" ? "" : String(val);
                                return (
                                  <TableCell
                                    className="max-w-[160px] cursor-pointer truncate px-2.5 py-1.5 font-mono text-xs whitespace-nowrap hover:bg-accent/50"
                                    key={col.id}
                                    onClick={() => {
                                      const text = val === null || val === undefined ? "NULL" : formatCellText(val);
                                      void navigator.clipboard?.writeText(text);
                                      toast.success(`Copied ${col.name}`);
                                    }}
                                  >
                                    {val === null || val === undefined ? (
                                      <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] italic text-muted-foreground">
                                        NULL
                                      </span>
                                    ) : typeof val === "boolean" ? (
                                      <span
                                        className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
                                          val ? "bg-success-soft text-success" : "bg-muted text-muted-foreground"
                                        }`}
                                      >
                                        {val ? "true" : "false"}
                                      </span>
                                    ) : strVal.length > 20 ? (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <span className="block truncate">{strVal}</span>
                                        </TooltipTrigger>
                                        <TooltipContent className="max-w-sm break-all font-mono text-[11px] font-normal">
                                          {strVal}
                                        </TooltipContent>
                                      </Tooltip>
                                    ) : (
                                      strVal
                                    )}
                                  </TableCell>
                                );
                              })}
                            </TableRow>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </div>

                {/* Pagination Footer — only shown when multiple pages exist */}
                {totalPreviewPages > 1 ? (
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/15 px-3 py-1.5 text-xs">
                    <Caption className="font-mono tabular-nums text-muted-foreground">
                      Showing {(pageStartIdx + 1).toLocaleString()}–
                      {Math.min(pageStartIdx + previewPageSize, filteredPreviewRows.length).toLocaleString()} of{" "}
                      {filteredPreviewRows.length.toLocaleString()} rows
                    </Caption>
                    <div className="flex items-center gap-1.5">
                      <Button
                        disabled={safePreviewPage <= 1}
                        onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        <ChevronLeft aria-hidden="true" className="size-3.5" />
                        Prev
                      </Button>
                      <span className="px-2 font-mono text-[11px] tabular-nums text-foreground">
                        Page {safePreviewPage} / {totalPreviewPages}
                      </span>
                      <Button
                        disabled={safePreviewPage >= totalPreviewPages}
                        onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))}
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        Next
                        <ChevronRight aria-hidden="true" className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* ================================================================= */}
            {/* TAB 3: ER DIAGRAM                                                 */}
            {/* ================================================================= */}
            {schema.tables.length > 0 && activeTab === "er" ? (
              <div className="min-h-[420px] min-w-0 flex-1 overflow-hidden md:min-h-0">
                <ErDiagramView exportRef={erExportRef} onOpenTable={handleOpenTableFromEr} schema={erSchema} />
              </div>
            ) : null}

            {/* ================================================================= */}
            {/* TAB 4: EXPORT                                                     */}
            {/* ================================================================= */}
            {schema.tables.length > 0 && activeTab === "export" && exportPreview ? (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {/* Syntax-Highlighted Code Preview */}
                <div className="min-h-[360px] min-w-0 flex-1 overflow-hidden md:min-h-0">
                  <CodeEditor
                    aria-label="Export preview"
                    language={exportPreview.language}
                    readOnly
                    showLineNumbers
                    value={exportPreview.content}
                  />
                </div>
              </div>
            ) : null}

            {/* ================================================================= */}
            {/* TAB 4: LIVE API                                                   */}
            {/* ================================================================= */}
            {schema.tables.length > 0 && activeTab === "api" ? (
              <LiveApiPanel dataset={dataset} saveContext={saveContext} schema={schema} />
            ) : null}
          </Tabs>

          {/* Right Collapsible Tables & Settings Sidebar (Canopy convention: workspace left, settings right) */}
          <aside
            aria-label="Tables and settings"
            className="flex h-full min-h-0 flex-col overflow-y-auto bg-card md:border-l md:border-border"
          >
            <WorkspacePanelHeader
              className="px-3"
              actions={
                <Popover.Root onOpenChange={setShowNewTablePopover} open={showNewTablePopover}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Popover.Trigger asChild>
                        <Button aria-label="New table" size="icon-xs" type="button" variant="outline">
                          <Plus aria-hidden="true" className="size-3.5" />
                        </Button>
                      </Popover.Trigger>
                    </TooltipTrigger>
                    <TooltipContent>New table</TooltipContent>
                  </Tooltip>
                  <Popover.Portal>
                    <Popover.Content
                      align="end"
                      className="z-50 w-[520px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card shadow-[0_8px_24px_rgba(0,0,0,0.08)] outline-none"
                      collisionPadding={16}
                      sideOffset={8}
                    >
                      {/* Header */}
                      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Table2 aria-hidden="true" className="size-4 text-muted-foreground" />
                          <Strong className="text-sm font-medium text-foreground">New table</Strong>
                        </div>
                        <Button
                          aria-label="Close new table popover"
                          onClick={() => setShowNewTablePopover(false)}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <X aria-hidden="true" className="size-4" />
                        </Button>
                      </div>

                      {/* Body */}
                      <div className="space-y-4 p-4">
                        <div className="grid grid-cols-[minmax(0,1fr)_104px] gap-2.5">
                          <div>
                            <Caption className="mb-1.5 block text-xs font-medium text-muted-foreground">
                              Table name
                            </Caption>
                            <Input
                              aria-label="New table name"
                              autoFocus
                              code
                              onChange={(event) => setNewTableName(event.currentTarget.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") handleCreateTable();
                              }}
                              placeholder="invoices"
                              size="sm"
                              value={newTableName}
                            />
                          </div>
                          <div>
                            <Caption className="mb-1.5 block text-xs font-medium text-muted-foreground">Rows</Caption>
                            <Input
                              aria-label="New table row count"
                              code
                              max={MAX_ROW_COUNT}
                              min={1}
                              onChange={(event) => {
                                const parsed = Number.parseInt(event.currentTarget.value, 10);
                                if (Number.isFinite(parsed)) setNewTableRowCount(clampRowCount(parsed));
                              }}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") handleCreateTable();
                              }}
                              size="sm"
                              type="number"
                              value={newTableRowCount}
                            />
                          </div>
                        </div>

                        <div>
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Caption className="text-xs font-medium text-muted-foreground">Columns</Caption>
                              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                                {newTableColumns.length}
                              </span>
                            </div>
                            <div className="flex items-center gap-1">
                              <Button onClick={addDraftTimestamps} size="xs" type="button" variant="ghost">
                                <Plus aria-hidden="true" className="size-3.5" />
                                <span>Timestamps</span>
                              </Button>
                              <Button
                                onClick={() => setNewTableColumns((prev) => [...prev, createDraftColumn()])}
                                size="xs"
                                type="button"
                                variant="outline"
                              >
                                <Plus aria-hidden="true" className="size-3.5" />
                                <span>Add column</span>
                              </Button>
                            </div>
                          </div>

                          {/* Hairline-divided column list */}
                          <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-card">
                            {newTableColumns.map((col, idx) => {
                              const colMeta = GENERATOR_MAP[col.generator];
                              return (
                                <div className="space-y-2 px-3 py-2.5 transition-colors hover:bg-muted/20" key={col.id}>
                                  <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                                    <div className="min-w-[120px] flex-1">
                                      <Input
                                        aria-label={`Column ${idx + 1} name`}
                                        code
                                        onChange={(event) =>
                                          updateDraftColumn(col.id, { name: event.currentTarget.value })
                                        }
                                        onKeyDown={(event) => {
                                          if (event.key === "Enter") handleCreateTable();
                                        }}
                                        placeholder={`column_${idx + 1}`}
                                        size="xs"
                                        value={col.name}
                                      />
                                    </div>

                                    <div className="min-w-0 flex-1 sm:w-36 sm:flex-none">
                                      <Select
                                        aria-label={`Column ${idx + 1} generator`}
                                        onChange={(event) => {
                                          const nextGen = event.currentTarget.value as GeneratorKind;
                                          const nextMeta = GENERATOR_MAP[nextGen];
                                          if (nextGen === "foreign_key") {
                                            const firstRef = newTableFkOptions[0]?.value ?? "";
                                            updateDraftColumn(col.id, {
                                              generator: nextGen,
                                              references: firstRef,
                                              options: firstRef,
                                            });
                                          } else {
                                            updateDraftColumn(col.id, {
                                              generator: nextGen,
                                              references: "",
                                              options: nextMeta.defaultOptions,
                                            });
                                          }
                                        }}
                                        size="xs"
                                        value={col.generator}
                                      >
                                        {GENERATOR_GROUPS.map((group) => (
                                          <optgroup key={group} label={group}>
                                            {GENERATOR_CATALOG.filter((g) => g.group === group).map((g) => (
                                              <option key={g.id} value={g.id}>
                                                {g.label}
                                              </option>
                                            ))}
                                          </optgroup>
                                        ))}
                                      </Select>
                                    </div>

                                    {/* Quiet segmented constraint strip (PK | NN | UQ) */}
                                    <div
                                      aria-label={`Column ${idx + 1} constraints`}
                                      className="flex h-7 shrink-0 items-center rounded-md bg-muted/70 p-0.5"
                                      role="group"
                                    >
                                      <button
                                        aria-label={`Toggle primary key for column ${idx + 1}`}
                                        aria-pressed={col.primaryKey}
                                        className={`h-6 rounded-[4px] px-1.5 font-mono text-[11px] font-medium transition-colors ${
                                          col.primaryKey
                                            ? "bg-card text-primary shadow-2xs ring-1 ring-border"
                                            : "text-muted-foreground hover:text-foreground"
                                        }`}
                                        onClick={() => updateDraftColumn(col.id, { primaryKey: !col.primaryKey })}
                                        type="button"
                                      >
                                        PK
                                      </button>
                                      <button
                                        aria-label={`Toggle not null for column ${idx + 1}`}
                                        aria-pressed={col.notNull || col.primaryKey}
                                        className={`h-6 rounded-[4px] px-1.5 font-mono text-[11px] font-medium transition-colors ${
                                          col.notNull || col.primaryKey
                                            ? "bg-card text-foreground shadow-2xs ring-1 ring-border"
                                            : "text-muted-foreground hover:text-foreground"
                                        }`}
                                        disabled={col.primaryKey}
                                        onClick={() => updateDraftColumn(col.id, { notNull: !col.notNull })}
                                        type="button"
                                      >
                                        NN
                                      </button>
                                      <button
                                        aria-label={`Toggle unique for column ${idx + 1}`}
                                        aria-pressed={col.unique || col.primaryKey}
                                        className={`h-6 rounded-[4px] px-1.5 font-mono text-[11px] font-medium transition-colors ${
                                          col.unique || col.primaryKey
                                            ? "bg-card text-foreground shadow-2xs ring-1 ring-border"
                                            : "text-muted-foreground hover:text-foreground"
                                        }`}
                                        disabled={col.primaryKey}
                                        onClick={() => updateDraftColumn(col.id, { unique: !col.unique })}
                                        type="button"
                                      >
                                        UQ
                                      </button>
                                    </div>

                                    <Button
                                      aria-label={`Remove column ${idx + 1}`}
                                      disabled={newTableColumns.length <= 1}
                                      onClick={() => removeDraftColumn(col.id)}
                                      size="icon-xs"
                                      type="button"
                                      variant="ghost"
                                    >
                                      <Trash2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                                    </Button>
                                  </div>

                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                    {col.generator === "foreign_key" ? (
                                      <Select
                                        aria-label={`Column ${idx + 1} foreign key distribution`}
                                        onChange={(event) =>
                                          updateDraftColumn(col.id, {
                                            fkDistribution: event.currentTarget.value as ForeignKeyDistribution,
                                          })
                                        }
                                        size="xs"
                                        value={col.fkDistribution}
                                      >
                                        <option value="uniform">Distribution: Uniform</option>
                                        <option value="zipf">Distribution: Zipf</option>
                                      </Select>
                                    ) : (
                                      <Input
                                        aria-label={`Column ${idx + 1} generator options`}
                                        code
                                        disabled={!colMeta.hasOptions}
                                        onChange={(event) =>
                                          updateDraftColumn(col.id, { options: event.currentTarget.value })
                                        }
                                        placeholder={colMeta.hasOptions ? colMeta.optionsPlaceholder : "Auto"}
                                        size="xs"
                                        value={colMeta.hasOptions ? col.options : ""}
                                      />
                                    )}

                                    <Select
                                      aria-label={`Column ${idx + 1} foreign key reference`}
                                      disabled={newTableFkOptions.length === 0}
                                      onChange={(event) => {
                                        const nextRef = event.currentTarget.value;
                                        if (nextRef) {
                                          updateDraftColumn(col.id, {
                                            references: nextRef,
                                            generator: "foreign_key",
                                            options: nextRef,
                                          });
                                        } else {
                                          updateDraftColumn(col.id, {
                                            references: "",
                                            generator: col.generator === "foreign_key" ? "uuid" : col.generator,
                                            options: col.generator === "foreign_key" ? "" : col.options,
                                          });
                                        }
                                      }}
                                      size="xs"
                                      value={col.references}
                                    >
                                      <option value="">
                                        {newTableFkOptions.length === 0 ? "No foreign key targets" : "No foreign key"}
                                      </option>
                                      {newTableFkOptions.map((opt) => (
                                        <option key={opt.value} value={opt.value}>
                                          {`Ref: ${opt.label}`}
                                        </option>
                                      ))}
                                    </Select>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Footer */}
                      <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/20 px-4 py-3">
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {`${newTableColumns.filter((c) => c.name.trim()).length} columns · ${newTableColumns.filter((c) => c.references || c.generator === "foreign_key").length} FK`}
                        </span>
                        <div className="flex items-center gap-2">
                          <Button onClick={() => setShowNewTablePopover(false)} size="sm" type="button" variant="ghost">
                            Cancel
                          </Button>
                          <Button onClick={handleCreateTable} size="sm" type="button">
                            Create table
                          </Button>
                        </div>
                      </div>
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              }
              meta={
                <span className="font-mono tabular-nums">
                  {schema.tables.length} {schema.tables.length === 1 ? "tbl" : "tbls"}
                </span>
              }
            >
              <Overline className="flex items-center gap-1.5 text-foreground">
                <Database aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                Tables
              </Overline>
            </WorkspacePanelHeader>

            {/* Table Rows — natural height capped at 45% so Rows, Seed & Relations stay visible above the fold */}
            <div className="max-h-[45%] shrink-0 overflow-y-auto">
              {schema.tables.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                  No tables yet. Click <span className="font-mono font-semibold text-foreground">+</span> to create one.
                </div>
              ) : (
                <ul className="divide-y divide-border" role="list">
                  {schema.tables.map((tbl) => {
                    const isSelected = tbl.id === activeTable?.id;
                    const isRenaming = renamingTableId === tbl.id;
                    return (
                      <li
                        className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 transition-colors ${
                          isSelected ? "bg-accent/70 text-foreground" : "bg-card hover:bg-muted/40"
                        }`}
                        key={tbl.id}
                      >
                        {isRenaming ? (
                          <form
                            className="flex min-w-0 flex-1 items-center gap-1"
                            onSubmit={(event) => {
                              event.preventDefault();
                              handleRenameTable(tbl.id, renameDraft);
                            }}
                          >
                            <Input
                              aria-label="Table name"
                              autoFocus
                              code
                              onBlur={() => handleRenameTable(tbl.id, renameDraft)}
                              onChange={(event) => setRenameDraft(event.currentTarget.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Escape") setRenamingTableId(null);
                              }}
                              size="xs"
                              value={renameDraft}
                            />
                          </form>
                        ) : (
                          <button
                            className="flex min-w-0 flex-1 items-center justify-between gap-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => {
                              setSelectedTableId(tbl.id);
                              setPreviewPage(1);
                            }}
                            type="button"
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <Table2
                                aria-hidden="true"
                                className={`size-3.5 shrink-0 ${isSelected ? "text-primary" : "text-muted-foreground"}`}
                              />
                              <span
                                className={`truncate font-mono text-xs ${
                                  isSelected ? "font-semibold text-primary" : "font-medium text-foreground"
                                }`}
                              >
                                {tbl.name}
                              </span>
                            </span>
                            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                              {tbl.rowCount.toLocaleString()}
                            </span>
                          </button>
                        )}

                        {!isRenaming ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                aria-label={`Table actions for ${tbl.name}`}
                                className="opacity-70 transition-opacity group-hover:opacity-100 data-[state=open]:opacity-100"
                                size="icon-xs"
                                type="button"
                                variant="ghost"
                              >
                                <MoreHorizontal aria-hidden="true" className="size-3.5" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" size="sm">
                              <DropdownMenuItem
                                onSelect={() => {
                                  setRenamingTableId(tbl.id);
                                  setRenameDraft(tbl.name);
                                }}
                              >
                                Rename
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => handleDuplicateTable(tbl.id)}>
                                Duplicate
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                disabled={schema.tables.length <= 1}
                                onSelect={() => handleDeleteTable(tbl.id)}
                              >
                                Delete table
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Per-Table Row Count + Global Deterministic Seed */}
            <div className="shrink-0 space-y-2.5 border-t border-border bg-muted/20 p-3">
              {activeTable ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Caption className="truncate font-semibold text-foreground">Rows</Caption>
                    <div className="w-[84px] shrink-0">
                      <Input
                        aria-label={`Row count for ${activeTable.name}`}
                        className="!px-2 text-right tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        code
                        max={MAX_ROW_COUNT}
                        min={1}
                        onChange={(event) => {
                          const val = Number.parseInt(event.currentTarget.value, 10);
                          if (Number.isFinite(val)) {
                            updateActiveTable((tbl) => ({ ...tbl, rowCount: clampRowCount(val) }));
                            setPreviewPage(1);
                          }
                        }}
                        size="xs"
                        type="number"
                        value={activeTable.rowCount}
                      />
                    </div>
                  </div>
                  <div
                    aria-label="Quick row count presets"
                    className="grid grid-cols-4 divide-x divide-input overflow-hidden rounded-md border border-input bg-card"
                    role="group"
                  >
                    {QUICK_ROW_COUNTS.map((presetCount) => {
                      const isActive = activeTable.rowCount === presetCount;
                      return (
                        <button
                          aria-pressed={isActive}
                          className={`h-7 font-mono text-[11px] tabular-nums transition-colors outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring ${
                            isActive
                              ? "bg-primary font-semibold text-primary-foreground"
                              : "bg-card text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                          }`}
                          key={presetCount}
                          onClick={() => {
                            updateActiveTable((tbl) => ({ ...tbl, rowCount: presetCount }));
                            setPreviewPage(1);
                          }}
                          type="button"
                        >
                          {presetCount >= 1000 ? `${presetCount / 1000}K` : String(presetCount)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className={activeTable ? "space-y-1.5 border-t border-border pt-2.5" : "space-y-1.5"}>
                <div className="flex items-center justify-between gap-2">
                  <Caption className="font-semibold text-foreground">Seed</Caption>
                  <Caption className="font-mono text-[10px] tabular-nums text-muted-foreground">
                    {dataset.totalRows.toLocaleString()} total
                  </Caption>
                </div>
                <div className="flex items-center gap-1.5">
                  <Input
                    aria-label="Deterministic generation seed"
                    code
                    onChange={(event) => {
                      const nextSeed = event.currentTarget.value;
                      commitSchema((prev) => ({ ...prev, seed: nextSeed }));
                      onSettingChangeRef.current("seed", nextSeed);
                    }}
                    placeholder="e.g. saas-2026"
                    size="xs"
                    value={schema.seed}
                  />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label="Randomize seed"
                        onClick={handleRandomizeSeed}
                        size="icon-xs"
                        type="button"
                        variant="outline"
                      >
                        <Shuffle aria-hidden="true" className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Randomize seed</TooltipContent>
                  </Tooltip>
                </div>
              </div>
            </div>

            {/* Relational Foreign Keys Overview */}
            {foreignKeyRelations.length > 0 ? (
              <div className="min-h-0 flex-1 overflow-y-auto border-t border-border p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <Overline className="flex items-center gap-1.5 text-muted-foreground">
                    <Link2 aria-hidden="true" className="size-3 text-primary" />
                    Relations
                  </Overline>
                  <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                    {foreignKeyRelations.length}
                  </span>
                </div>
                <ul className="space-y-1" role="list">
                  {foreignKeyRelations.map((rel) => {
                    const isRelatedToActive = rel.fromTableId === activeTable?.id || rel.toTableId === activeTable?.id;
                    return (
                      <li key={rel.id}>
                        <button
                          className={`group flex w-full flex-col gap-0.5 rounded-md border px-2 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                            isRelatedToActive
                              ? "border-primary/25 bg-accent/50 hover:bg-accent/80"
                              : "border-transparent bg-muted/25 hover:border-border hover:bg-muted/50"
                          }`}
                          onClick={() => {
                            const nextId =
                              rel.fromTableId === activeTable?.id && rel.toTableId ? rel.toTableId : rel.fromTableId;
                            setSelectedTableId(nextId);
                            setPreviewPage(1);
                          }}
                          type="button"
                        >
                          <span className="flex items-center justify-between gap-1 font-mono text-[11px] leading-tight">
                            <span className="truncate font-medium text-foreground">
                              {rel.fromTable}.{rel.fromColumn}
                            </span>
                            {rel.distribution === "zipf" ? (
                              <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[9px] font-medium text-muted-foreground uppercase">
                                zipf
                              </span>
                            ) : null}
                          </span>
                          <span className="flex items-center gap-1 truncate font-mono text-[10px] text-muted-foreground">
                            <ArrowRight aria-hidden="true" className="size-2.5 shrink-0 text-primary" />
                            <span className="truncate">
                              {rel.toTable}.{rel.toColumn}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </aside>
        </SplitStack>

        {/* ===================================================================== */}
        {/* IMPORT SCHEMA DIALOG                                                  */}
        {/* ===================================================================== */}
        <Dialog.Root onOpenChange={setImportOpen} open={importOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
            <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex max-h-[85vh] w-[min(720px,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-lg outline-none">
              <div className="flex h-[51px] shrink-0 items-center justify-between gap-3 border-b border-border px-4">
                <div className="flex items-center gap-2">
                  <FileCode2 aria-hidden="true" className="size-4 text-primary" />
                  <Dialog.Title className="text-sm font-semibold text-foreground">Import Schema</Dialog.Title>
                </div>
                <Dialog.Close asChild>
                  <Button aria-label="Close import dialog" size="icon-xs" type="button" variant="ghost">
                    <X aria-hidden="true" className="size-4" />
                  </Button>
                </Dialog.Close>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/15 px-4 py-2">
                <Dialog.Description className="text-xs text-muted-foreground">
                  Paste SQL CREATE TABLE DDL, Prisma models, or a JSON sample to infer tables, generators, and foreign
                  keys.
                </Dialog.Description>
                <div className="flex items-center gap-1.5">
                  <div className="w-[128px]">
                    <Select
                      aria-label="Import schema format"
                      onChange={(event) => setImportFormat(event.currentTarget.value as ImportFormat)}
                      size="xs"
                      value={importFormat}
                    >
                      <option value="auto">Auto-detect</option>
                      <option value="sql">SQL DDL</option>
                      <option value="prisma">Prisma</option>
                      <option value="json">JSON Sample</option>
                    </Select>
                  </div>
                  <Button
                    onClick={() => {
                      setImportFormat("sql");
                      setImportSource(IMPORT_SAMPLES.sql);
                      setActiveImportPresetId(null);
                    }}
                    size="xs"
                    type="button"
                    variant="ghost"
                  >
                    SQL
                  </Button>
                  <Button
                    onClick={() => {
                      setImportFormat("prisma");
                      setImportSource(IMPORT_SAMPLES.prisma);
                      setActiveImportPresetId(null);
                    }}
                    size="xs"
                    type="button"
                    variant="ghost"
                  >
                    Prisma
                  </Button>
                  <Button
                    onClick={() => {
                      setImportFormat("json");
                      setImportSource(IMPORT_SAMPLES.json);
                      setActiveImportPresetId(null);
                    }}
                    size="xs"
                    type="button"
                    variant="ghost"
                  >
                    JSON
                  </Button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <div className="mb-3 flex flex-wrap items-center gap-1.5">
                  <Caption className="mr-1 inline-flex items-center gap-1 font-medium text-muted-foreground">
                    <Sparkles aria-hidden="true" className="size-3 text-primary" />
                    Quick presets:
                  </Caption>
                  {SCHEMA_PRESETS.map((preset) => {
                    const isActive = activeImportPresetId === preset.id;
                    return (
                      <Button
                        className={isActive ? "border-primary bg-accent text-primary" : undefined}
                        key={preset.id}
                        onClick={() => handlePreviewPresetInImport(preset.id)}
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        {preset.label}
                      </Button>
                    );
                  })}
                </div>

                <div className="h-[280px] overflow-hidden rounded-lg border border-border">
                  <CodeEditor
                    aria-label="Schema source to import"
                    language={importEditorLanguage}
                    onChange={(nextValue) => {
                      setImportSource(nextValue);
                      setActiveImportPresetId(null);
                    }}
                    placeholder="Paste CREATE TABLE SQL, Prisma models, or a JSON array/object sample…"
                    showLineNumbers
                    value={importSource}
                  />
                </div>

                {importOutcome ? (
                  importOutcome.ok ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2 text-xs">
                      <Badge className="rounded-md font-mono text-[10px]" variant="secondary">
                        {importOutcome.format.toUpperCase()}
                      </Badge>
                      <span className="font-medium text-foreground">
                        Detected {importOutcome.tables.length} {importOutcome.tables.length === 1 ? "table" : "tables"}:
                      </span>
                      {importOutcome.tables.map((t) => (
                        <span
                          className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-foreground"
                          key={t.id}
                        >
                          {t.name} ({t.columns.length})
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div
                      className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                      role="alert"
                    >
                      {importOutcome.error}
                    </div>
                  )
                ) : null}
              </div>

              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/15 px-4 py-3">
                <Muted className="text-xs">
                  Inferred column generators can be customized in the Schema tab after import.
                </Muted>
                <div className="flex items-center gap-2">
                  <Dialog.Close asChild>
                    <Button size="sm" type="button" variant="ghost">
                      Cancel
                    </Button>
                  </Dialog.Close>
                  <Button
                    disabled={!importOutcome?.ok}
                    onClick={() => handleApplyImport("append")}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Append Tables
                  </Button>
                  <Button
                    disabled={!importOutcome?.ok}
                    onClick={() => handleApplyImport("replace")}
                    size="sm"
                    type="button"
                    variant="default"
                  >
                    Replace Schema
                  </Button>
                </div>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </TooltipProvider>
  );
}

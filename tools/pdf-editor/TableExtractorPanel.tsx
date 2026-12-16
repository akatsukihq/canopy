"use client";

import { useTranslations as useToolTranslations } from "next-intl";
import {
  Check,
  Copy,
  Download,
  Eraser,
  Loader2,
  RotateCcw,
  ScanSearch,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useId, useState } from "react";

import {
  Badge,
  Button,
  Caption,
  Popover,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import { DEFAULT_COL_TOLERANCE, DEFAULT_ROW_TOLERANCE, type TableRegion } from "./plan";

export type TableExportFormat = "csv" | "json" | "markdown";

export interface TableExtractorPanelProps {
  readonly disabled?: boolean;
  readonly scanning: boolean;
  readonly region: TableRegion | null;
  readonly rows: readonly (readonly string[])[];
  readonly hasHeader: boolean;
  readonly rowTolerance: number;
  readonly colTolerance: number;
  readonly format: TableExportFormat;
  readonly copied: boolean;
  readonly onAutoDetect: () => void;
  readonly onClearRegion: () => void;
  readonly onRowToleranceChange: (value: number) => void;
  readonly onColToleranceChange: (value: number) => void;
  readonly onHasHeaderChange: (checked: boolean) => void;
  readonly onCleanEmpty: () => void;
  readonly onCellChange: (rowIndex: number, colIndex: number, value: string) => void;
  readonly onDeleteRow: (rowIndex: number) => void;
  readonly onDeleteCol: (colIndex: number) => void;
  readonly onFormatChange: (format: TableExportFormat) => void;
  readonly onCopy: () => void;
  readonly onDownload: () => void;
}

export function TableExtractorPanel({
  disabled = false,
  scanning,
  region,
  rows,
  hasHeader,
  rowTolerance,
  colTolerance,
  format,
  copied,
  onAutoDetect,
  onClearRegion,
  onRowToleranceChange,
  onColToleranceChange,
  onHasHeaderChange,
  onCleanEmpty,
  onCellChange,
  onDeleteRow,
  onDeleteCol,
  onFormatChange,
  onCopy,
  onDownload,
}: TableExtractorPanelProps) {
  const toolText = useToolTranslations("Tool.runtime");
  const id = useId();
  const [tuneOpen, setTuneOpen] = useState(false);

  const rowCount = rows.length;
  const colCount = rowCount > 0 ? Math.max(...rows.map((r) => r.length)) : 0;
  const tolerancesModified =
    Math.abs(rowTolerance - DEFAULT_ROW_TOLERANCE) > 0.0005 || Math.abs(colTolerance - DEFAULT_COL_TOLERANCE) > 0.0005;

  const formatLabel =
    format === "csv"
      ? toolText("workspace.formatCsv")
      : format === "json"
        ? toolText("workspace.formatJson")
        : toolText("workspace.formatMarkdown");

  return (
    <TooltipProvider>
      <div className="flex h-full min-h-0 flex-col">
        {/* Compact Single-Row Table Toolbar */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-muted/20 px-3 py-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                className="rounded-md"
                disabled={disabled || scanning}
                size="xs"
                variant="outline"
                onClick={onAutoDetect}
              >
                {scanning ? <Loader2 aria-hidden="true" className="animate-spin" /> : <ScanSearch aria-hidden="true" />}
                <span>{scanning ? toolText("workspace.detectingTable") : "Auto-detect"}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{toolText("workspace.autoDetectTable")}</TooltipContent>
          </Tooltip>

          {region && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button className="rounded-md" disabled={disabled} size="xs" variant="ghost" onClick={onClearRegion}>
                  <X aria-hidden="true" />
                  <span>Clear</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>{toolText("workspace.clearRegion")}</TooltipContent>
            </Tooltip>
          )}

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                className="rounded-md"
                disabled={disabled || rowCount === 0}
                size="xs"
                variant="outline"
                onClick={onCleanEmpty}
              >
                <Eraser aria-hidden="true" />
                <span>Clean empty</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{toolText("workspace.cleanEmpty")}</TooltipContent>
          </Tooltip>

          <Popover.Root open={tuneOpen} onOpenChange={setTuneOpen}>
            <Popover.Trigger asChild>
              <Button aria-expanded={tuneOpen} className="rounded-md" disabled={disabled} size="xs" variant="outline">
                <SlidersHorizontal aria-hidden="true" />
                <span>Tune Grid</span>
              </Button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="end"
                className="z-50 w-72 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-md outline-none"
                collisionPadding={16}
                sideOffset={6}
              >
                <div className="flex items-center justify-between border-b border-border bg-muted/30 px-3 py-2">
                  <span className="text-xs font-semibold text-foreground">Tune Grid</span>
                  {tolerancesModified && (
                    <Button
                      className="rounded-md"
                      size="xs"
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        onRowToleranceChange(DEFAULT_ROW_TOLERANCE);
                        onColToleranceChange(DEFAULT_COL_TOLERANCE);
                      }}
                    >
                      <RotateCcw aria-hidden="true" />
                      <span>Reset</span>
                    </Button>
                  )}
                </div>

                <div className="grid gap-3 p-3">
                  <label className="grid gap-1.5" htmlFor={`${id}-row-tol`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-foreground">{toolText("workspace.rowTolerance")}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {Math.round(rowTolerance * 1000)}
                      </span>
                    </div>
                    <input
                      id={`${id}-row-tol`}
                      className="h-2 w-full cursor-pointer accent-primary"
                      disabled={disabled}
                      max={0.028}
                      min={0.003}
                      step={0.001}
                      type="range"
                      value={rowTolerance}
                      onChange={(event) => onRowToleranceChange(Number(event.target.value))}
                    />
                  </label>

                  <label className="grid gap-1.5" htmlFor={`${id}-col-tol`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-foreground">{toolText("workspace.colTolerance")}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {Math.round(colTolerance * 1000)}
                      </span>
                    </div>
                    <input
                      id={`${id}-col-tol`}
                      className="h-2 w-full cursor-pointer accent-primary"
                      disabled={disabled}
                      max={0.06}
                      min={0.006}
                      step={0.002}
                      type="range"
                      value={colTolerance}
                      onChange={(event) => onColToleranceChange(Number(event.target.value))}
                    />
                  </label>

                  <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
                    <label className="cursor-pointer text-xs font-medium text-foreground" htmlFor={`${id}-header-row`}>
                      {toolText("workspace.firstRowHeader")}
                    </label>
                    <Switch
                      checked={hasHeader}
                      disabled={disabled}
                      id={`${id}-header-row`}
                      onCheckedChange={onHasHeaderChange}
                    />
                  </div>
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>

          {rowCount > 0 && (
            <Badge className="ml-auto shrink-0" variant="tag">
              {toolText("workspace.tableRowsCols", { rows: rowCount, cols: colCount })}
            </Badge>
          )}
        </div>

        {/* Full-Height Editable Data Grid */}
        <div className="min-h-0 flex-1 overflow-auto bg-card max-md:min-h-[240px]">
          {!region ? (
            <div className="flex h-full min-h-40 flex-col items-center justify-center gap-1.5 px-4 py-6 text-center">
              <Caption className="max-w-xs text-muted-foreground">{toolText("workspace.tableEmpty")}</Caption>
            </div>
          ) : rowCount === 0 ? (
            <div className="flex h-full min-h-40 flex-col items-center justify-center gap-1.5 px-4 py-6 text-center">
              <Caption className="max-w-xs text-muted-foreground">{toolText("workspace.tableNoText")}</Caption>
            </div>
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-muted">
                <tr className="border-b border-border">
                  <th className="w-7 border-r border-border px-1 py-1 text-center font-mono text-[10px] text-muted-foreground">
                    #
                  </th>
                  {Array.from({ length: colCount }, (_, colIndex) => (
                    <th
                      key={colIndex}
                      className="min-w-[6.5rem] border-r border-border px-1.5 py-1 text-left font-medium text-muted-foreground last:border-r-0"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[10px]">C{colIndex + 1}</span>
                        {colCount > 1 && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                aria-label={toolText("workspace.deleteCol")}
                                className="inline-flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
                                disabled={disabled}
                                type="button"
                                onClick={() => onDeleteCol(colIndex)}
                              >
                                <X aria-hidden="true" className="size-3" />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>{toolText("workspace.deleteCol")}</TooltipContent>
                          </Tooltip>
                        )}
                      </div>
                    </th>
                  ))}
                  <th className="w-7 px-1 py-1" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row, rowIndex) => {
                  const isHeaderRow = hasHeader && rowIndex === 0;
                  return (
                    <tr key={rowIndex} className={isHeaderRow ? "bg-accent/45" : "bg-card hover:bg-muted/30"}>
                      <td className="border-r border-border px-1 py-0.5 text-center font-mono text-[10px] text-muted-foreground">
                        {isHeaderRow ? "H" : rowIndex + 1}
                      </td>
                      {Array.from({ length: colCount }, (_, colIndex) => (
                        <td key={colIndex} className="border-r border-border p-0 last:border-r-0">
                          <input
                            aria-label={`Row ${rowIndex + 1} Column ${colIndex + 1}`}
                            className={`h-7 w-full min-w-[6.5rem] bg-transparent px-1.5 text-xs text-foreground outline-none focus:bg-accent/60 focus:ring-1 focus:ring-inset focus:ring-primary ${
                              isHeaderRow ? "font-semibold" : "font-normal"
                            }`}
                            disabled={disabled}
                            type="text"
                            value={row[colIndex] ?? ""}
                            onChange={(event) => onCellChange(rowIndex, colIndex, event.target.value)}
                          />
                        </td>
                      ))}
                      <td className="px-0.5 py-0.5 text-center">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              aria-label={toolText("workspace.deleteRow")}
                              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
                              disabled={disabled}
                              type="button"
                              onClick={() => onDeleteRow(rowIndex)}
                            >
                              <Trash2 aria-hidden="true" className="size-3" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>{toolText("workspace.deleteRow")}</TooltipContent>
                        </Tooltip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Sticky Bottom Export Bar: Format Selector + Copy + Download */}
        <div className="flex shrink-0 items-center gap-2 border-t border-border bg-card px-3 py-2.5 max-md:flex-wrap">
          <Select value={format} onValueChange={(next) => onFormatChange(next as TableExportFormat)}>
            <SelectTrigger
              aria-label={toolText("workspace.tableFormat")}
              className="w-[6.75rem] shrink-0 rounded-md"
              size="sm"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="csv">{toolText("workspace.formatCsv")}</SelectItem>
              <SelectItem value="json">{toolText("workspace.formatJson")}</SelectItem>
              <SelectItem value="markdown">{toolText("workspace.formatMarkdown")}</SelectItem>
            </SelectContent>
          </Select>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label={toolText("workspace.copyTable", { format: formatLabel })}
                className="shrink-0 rounded-md"
                disabled={disabled || rowCount === 0}
                size="sm"
                variant="outline"
                onClick={onCopy}
              >
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                <span>{copied ? toolText("workspace.copied") : "Copy"}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{toolText("workspace.copyTable", { format: formatLabel })}</TooltipContent>
          </Tooltip>

          <Button
            className="min-w-0 flex-1 rounded-md max-md:min-w-[140px]"
            disabled={disabled || rowCount === 0}
            size="sm"
            onClick={onDownload}
          >
            <Download aria-hidden="true" />
            <span className="truncate">{toolText("workspace.downloadTable", { format: formatLabel })}</span>
          </Button>
        </div>
      </div>
    </TooltipProvider>
  );
}

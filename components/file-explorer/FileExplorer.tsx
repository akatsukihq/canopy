"use client";

import { Check, ChevronRight, FilePlus, FileText, Folder, FolderOpen, FolderPlus, Trash2, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { Button, Input, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/index.tsx";

import { type FileTreeNode, normalizeFolderPath } from "./tree";

const TREE_EASE = [0.22, 1, 0.36, 1] as const;

type CreateDraft = { readonly kind: "file" | "folder"; readonly parentDir: string } | null;

export type FileExplorerCreateResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

export type FileExplorerRowContext = {
  readonly depth: number;
  readonly paddingLeft: number;
  readonly isActive: boolean;
};

export interface FileExplorerProps<TFile> {
  title?: string;
  nodes: readonly FileTreeNode<TFile>[];
  activeFileId: string | null;
  onSelectFile: (file: TFile) => void;
  onDoubleClickFile?: (file: TFile) => void;
  getFileId: (file: TFile) => string;
  getFileLabel: (file: TFile) => string;
  renderFileIcon?: (file: TFile) => ReactNode;
  renderFileActions?: (file: TFile) => ReactNode;
  renderFileRow?: (file: TFile, defaultRow: ReactNode, context: FileExplorerRowContext) => ReactNode;
  headerLeading?: ReactNode;
  headerActions?: ReactNode;
  headerClassName?: string;
  monoLabels?: boolean;
  canCreateFile?: boolean;
  createFileDisabledTooltip?: string;
  onCreateFile?: (name: string, parentFolder: string) => FileExplorerCreateResult;
  onCreateFolder?: (name: string, parentFolder: string) => FileExplorerCreateResult;
  onDeleteFolder?: (folderPath: string) => void;
  canDeleteFolder?: (folderPath: string) => boolean;
  filePlaceholder?: string;
  folderPlaceholder?: string;
  disabled?: boolean;
}

function collectAncestorPaths(folderPath: string): string[] {
  const clean = normalizeFolderPath(folderPath);
  if (!clean) return [];
  const parts = clean.split("/");
  const result: string[] = [];
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    result.push(current);
  }
  return result;
}

export function FileExplorer<TFile>({
  title = "Files",
  nodes,
  activeFileId,
  onSelectFile,
  onDoubleClickFile,
  getFileId,
  getFileLabel,
  renderFileIcon,
  renderFileActions,
  renderFileRow,
  headerLeading,
  headerActions,
  headerClassName = "h-10",
  monoLabels = false,
  canCreateFile = true,
  createFileDisabledTooltip = "Cannot add more files",
  onCreateFile,
  onCreateFolder,
  onDeleteFolder,
  canDeleteFolder,
  filePlaceholder = "Untitled",
  folderPlaceholder = "folder",
  disabled = false,
}: FileExplorerProps<TFile>) {
  const errorId = useId();
  const prefersReducedMotion = useReducedMotion();
  const microTransition = prefersReducedMotion ? { duration: 0 } : { duration: 0.15, ease: TREE_EASE };

  const [collapsedFolders, setCollapsedFolders] = useState<Readonly<Record<string, boolean>>>({});
  const [createDraft, setCreateDraft] = useState<CreateDraft>(null);
  const [createValue, setCreateValue] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const createInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (createDraft) {
      createInputRef.current?.focus();
    }
  }, [createDraft]);

  function expandFolderPath(folderPath: string) {
    const ancestors = collectAncestorPaths(folderPath);
    if (ancestors.length === 0) return;
    setCollapsedFolders((current) => {
      const next = { ...current };
      for (const ancestor of ancestors) {
        next[ancestor] = false;
      }
      return next;
    });
  }

  function startCreate(kind: "file" | "folder", parentDir = "") {
    if (disabled) return;
    if (kind === "file" && (!onCreateFile || !canCreateFile)) return;
    if (kind === "folder" && !onCreateFolder) return;
    if (parentDir) {
      expandFolderPath(parentDir);
    }
    setCreateError(null);
    setCreateValue("");
    setCreateDraft({ kind, parentDir });
  }

  function cancelCreate() {
    setCreateDraft(null);
    setCreateValue("");
    setCreateError(null);
  }

  function commitCreate() {
    if (!createDraft || disabled) return;
    const handler = createDraft.kind === "folder" ? onCreateFolder : onCreateFile;
    if (!handler) return;

    const result = handler(createValue, createDraft.parentDir);
    if (!result.ok) {
      setCreateError(result.error);
      return;
    }

    if (createDraft.kind === "folder") {
      const raw = createValue.trim().replace(/^\/+/, "");
      const combined = createDraft.parentDir && raw ? `${createDraft.parentDir}/${raw}` : raw;
      expandFolderPath(combined);
    } else if (createDraft.parentDir) {
      expandFolderPath(createDraft.parentDir);
    }
    cancelCreate();
  }

  function renderTreeNodes(treeNodes: readonly FileTreeNode<TFile>[], depth = 0): ReactNode {
    return treeNodes.map((node) => {
      const padLeft = 8 + depth * 12;

      if (node.kind === "folder") {
        const isCollapsed = Boolean(collapsedFolders[node.path]);
        const FolderIcon = isCollapsed ? Folder : FolderOpen;
        const allowDelete = Boolean(onDeleteFolder) && (!canDeleteFolder || canDeleteFolder(node.path));

        return (
          <div key={`folder:${node.path}`}>
            <div
              className="group flex h-7 items-center gap-1 pr-1.5 text-xs text-foreground hover:bg-muted/60"
              style={{ paddingLeft: `${padLeft}px` }}
            >
              <button
                aria-expanded={!isCollapsed}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setCollapsedFolders((current) => ({ ...current, [node.path]: !current[node.path] }))}
                type="button"
              >
                <ChevronRight
                  aria-hidden="true"
                  className={
                    isCollapsed
                      ? "size-3 shrink-0 text-muted-foreground transition-transform duration-150"
                      : "size-3 shrink-0 rotate-90 text-muted-foreground transition-transform duration-150"
                  }
                />
                <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary/80" />
                <span className="truncate font-medium">{node.name}</span>
              </button>

              {(onCreateFile || onCreateFolder || allowDelete) && (
                <div className="flex shrink-0 items-center opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
                  {onCreateFile ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={`New file in ${node.path}`}
                          className="!size-5 !min-h-0 !p-0 text-muted-foreground hover:text-foreground"
                          disabled={disabled || !canCreateFile}
                          onClick={() => startCreate("file", node.path)}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <FilePlus aria-hidden="true" className="size-3" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {canCreateFile ? `New file in ${node.path}` : createFileDisabledTooltip}
                      </TooltipContent>
                    </Tooltip>
                  ) : null}

                  {onCreateFolder ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={`New folder in ${node.path}`}
                          className="!size-5 !min-h-0 !p-0 text-muted-foreground hover:text-foreground"
                          disabled={disabled}
                          onClick={() => startCreate("folder", node.path)}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <FolderPlus aria-hidden="true" className="size-3" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{`New folder in ${node.path}`}</TooltipContent>
                    </Tooltip>
                  ) : null}

                  {allowDelete && onDeleteFolder ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={`Delete folder ${node.path}`}
                          className="!size-5 !min-h-0 !p-0 text-muted-foreground hover:text-destructive"
                          disabled={disabled}
                          onClick={() => onDeleteFolder(node.path)}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <Trash2 aria-hidden="true" className="size-3" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{`Delete ${node.path}`}</TooltipContent>
                    </Tooltip>
                  ) : null}
                </div>
              )}
            </div>

            <AnimatePresence initial={false}>
              {!isCollapsed ? (
                <motion.div
                  animate={{ height: "auto", opacity: 1 }}
                  className="overflow-hidden"
                  exit={{ height: 0, opacity: 0 }}
                  initial={{ height: 0, opacity: 0 }}
                  transition={microTransition}
                >
                  {renderTreeNodes(node.children, depth + 1)}
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        );
      }

      const fileId = getFileId(node.file);
      const label = getFileLabel(node.file);
      const isActive = activeFileId !== null && fileId === activeFileId;
      const rowPaddingLeft = padLeft + 14;
      const icon = renderFileIcon ? (
        renderFileIcon(node.file)
      ) : (
        <FileText aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      );

      const defaultRow = (
        <div
          className={
            isActive
              ? "group flex h-7 items-center gap-1 bg-accent pr-1.5 text-xs font-medium text-accent-foreground"
              : "group flex h-7 items-center gap-1 pr-1.5 text-xs text-foreground hover:bg-muted/60"
          }
          style={{ paddingLeft: `${rowPaddingLeft}px` }}
        >
          <button
            aria-current={isActive ? "true" : undefined}
            className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left outline-none focus-visible:rounded-sm focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            disabled={disabled}
            onClick={() => onSelectFile(node.file)}
            onDoubleClick={() => onDoubleClickFile?.(node.file)}
            type="button"
          >
            {icon}
            <span className={monoLabels ? "truncate font-mono text-[11.5px]" : "truncate text-xs"}>{label}</span>
          </button>
          {renderFileActions ? renderFileActions(node.file) : null}
        </div>
      );

      if (renderFileRow) {
        return (
          <div key={`file:${fileId}`}>
            {renderFileRow(node.file, defaultRow, {
              depth,
              paddingLeft: rowPaddingLeft,
              isActive,
            })}
          </div>
        );
      }

      return <div key={`file:${fileId}`}>{defaultRow}</div>;
    });
  }

  return (
    <TooltipProvider>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          className={`flex shrink-0 items-center justify-between gap-1 border-b border-border px-2.5 ${headerClassName}`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {headerLeading}
            <span className="truncate text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              {title}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {onCreateFile ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label="New file"
                    className="text-muted-foreground hover:text-foreground"
                    disabled={disabled || !canCreateFile}
                    onClick={() => startCreate("file")}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <FilePlus aria-hidden="true" className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{canCreateFile ? "New file" : createFileDisabledTooltip}</TooltipContent>
              </Tooltip>
            ) : null}

            {onCreateFolder ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label="New folder"
                    className="text-muted-foreground hover:text-foreground"
                    disabled={disabled}
                    onClick={() => startCreate("folder")}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <FolderPlus aria-hidden="true" className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>New folder</TooltipContent>
              </Tooltip>
            ) : null}

            {headerActions}
          </div>
        </div>

        <AnimatePresence initial={false}>
          {createDraft ? (
            <motion.div
              animate={{ height: "auto", opacity: 1 }}
              className="overflow-hidden border-b border-border bg-muted/30"
              exit={{ height: 0, opacity: 0 }}
              initial={{ height: 0, opacity: 0 }}
              transition={microTransition}
            >
              <div className="space-y-1.5 p-2">
                <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                  <span className="truncate">
                    {createDraft.kind === "folder" ? "New folder" : "New file"}
                    {createDraft.parentDir ? ` in ${createDraft.parentDir}/` : ""}
                  </span>
                  <button
                    aria-label="Cancel creation"
                    className="text-muted-foreground hover:text-foreground"
                    onClick={cancelCreate}
                    type="button"
                  >
                    <X aria-hidden="true" className="size-3" />
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  <Input
                    aria-describedby={createError ? errorId : undefined}
                    aria-invalid={createError ? true : undefined}
                    aria-label={createDraft.kind === "folder" ? "New folder name" : "New file name"}
                    className="min-w-0 flex-1"
                    code={monoLabels}
                    disabled={disabled}
                    onChange={(event) => {
                      setCreateValue(event.currentTarget.value);
                      if (createError) setCreateError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        event.stopPropagation();
                        commitCreate();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        cancelCreate();
                      }
                    }}
                    placeholder={createDraft.kind === "folder" ? folderPlaceholder : filePlaceholder}
                    ref={createInputRef}
                    size="xs"
                    spellCheck={false}
                    type="text"
                    value={createValue}
                  />
                  <Button
                    aria-label="Confirm creation"
                    disabled={disabled}
                    onClick={commitCreate}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <Check aria-hidden="true" className="size-3.5 text-primary" />
                  </Button>
                </div>
                {createError ? (
                  <p className="text-[11px] text-destructive" id={errorId} role="alert">
                    {createError}
                  </p>
                ) : null}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">{renderTreeNodes(nodes)}</div>
      </div>
    </TooltipProvider>
  );
}

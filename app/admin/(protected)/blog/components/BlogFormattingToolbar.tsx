"use client";

import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import type {} from "@tiptap/starter-kit";
import type {} from "@tiptap/extension-table";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  ChevronDown,
  CodeXml,
  Heading,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Loader2,
  Minus,
  MoreHorizontal,
  Pilcrow,
  Plus,
  Quote,
  Redo2,
  SquareCode,
  Strikethrough,
  Subscript,
  Superscript,
  Table2,
  Underline,
  Undo2,
  Upload,
  Workflow,
  X,
} from "lucide-react";
import type { BlogImage } from "@/lib/blog/document";
import { captureBlogInsertion, createBlogTable } from "../lib/editorInsertion";
import {
  BackButton,
  Button,
  FieldLabel,
  Input,
  Label,
  Popover,
  Separator,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import styles from "./BlogEditor.module.css";
import { BlogEditorLinkForm } from "./BlogLinkForm";
import { BlogHeadingMenuItems } from "./BlogHeadingMenuItems";
import { BlogColorPalette, BLOG_HIGHLIGHT_COLORS } from "./BlogColorPalette";
import { WorkflowRecipeForm } from "./BlogWorkflowView";

type Props = {
  editor: Editor | null;
  disabled?: boolean;
  imageRequest?: number;
  onImageRequestHandled?: () => void;
  onUploadImage: (file: File) => Promise<BlogImage | null>;
  onDeleteImage?: (image: BlogImage) => Promise<void>;
};
const menuClass =
  "z-50 max-h-[min(70vh,var(--radix-popover-content-available-height))] overflow-y-auto rounded-lg border border-border bg-card p-2 shadow-lg";

const ACCEPTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function formatImageSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function EditorMenuItem(props: ComponentProps<typeof Button>) {
  return <Button size="xs" variant="ghost" className="justify-start text-sm font-normal" {...props} />;
}

function BlogTablePicker({
  onInsert,
  onBack,
  disabled,
  error,
}: {
  onInsert: (columns: number, rows: number) => void;
  onBack: () => void;
  disabled: boolean;
  error: string;
}) {
  const id = useId();
  const [size, setSize] = useState({ columns: "3", rows: "3" });
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const columns = Number(size.columns);
  const rows = Number(size.rows);
  const valid = [columns, rows].every((value) => Number.isInteger(value) && value >= 1 && value <= 20);
  const activeColumn = Math.max(1, Math.min(8, Math.floor(columns) || 1));
  const activeRow = Math.max(1, Math.min(8, Math.floor(rows) || 1));
  function choose(column: number, row: number) {
    setSize({ columns: String(column), rows: String(row) });
  }
  useEffect(() => {
    cells.current[18]?.focus();
  }, []);
  return (
    <div className="space-y-2 [@media(pointer:coarse)]:[&_input]:min-h-11 [@media(pointer:coarse)]:[&_button:not([role=gridcell])]:min-h-11">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[13px] font-semibold">Insert table</p>
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {valid ? `${columns} × ${rows}` : "Choose a size"}
        </span>
      </div>
      <div
        role="grid"
        aria-label="Table size, columns by rows"
        aria-rowcount={8}
        aria-colcount={8}
        className="space-y-0.5"
      >
        {Array.from({ length: 8 }, (_, rowIndex) => (
          <div role="row" key={rowIndex} className="grid grid-cols-8 gap-0.5">
            {Array.from({ length: 8 }, (_, columnIndex) => {
              const column = columnIndex + 1;
              const row = rowIndex + 1;
              const active = column === activeColumn && row === activeRow;
              return (
                <Button
                  key={column}
                  ref={(element) => {
                    cells.current[rowIndex * 8 + columnIndex] = element;
                  }}
                  role="gridcell"
                  size="icon-sm"
                  variant="outline"
                  tabIndex={active ? 0 : -1}
                  aria-colindex={column}
                  aria-rowindex={row}
                  aria-selected={active}
                  aria-label={`${column} ${column === 1 ? "column" : "columns"}, ${row} ${row === 1 ? "row" : "rows"}`}
                  disabled={disabled}
                  data-highlighted={column <= columns && row <= rows}
                  className="aspect-square h-auto w-full min-w-0 rounded-sm p-0 data-[highlighted=true]:border-primary data-[highlighted=true]:bg-primary/15"
                  onPointerEnter={() => {
                    if (!disabled) choose(column, row);
                  }}
                  onFocus={() => choose(column, row)}
                  onClick={() => onInsert(column, row)}
                  onKeyDown={(event) => {
                    let nextColumn = column;
                    let nextRow = row;
                    switch (event.key) {
                      case "ArrowLeft":
                        nextColumn = Math.max(1, column - 1);
                        break;
                      case "ArrowRight":
                        nextColumn = Math.min(8, column + 1);
                        break;
                      case "ArrowUp":
                        nextRow = Math.max(1, row - 1);
                        break;
                      case "ArrowDown":
                        nextRow = Math.min(8, row + 1);
                        break;
                      case "Home":
                        nextColumn = 1;
                        if (event.ctrlKey || event.metaKey) nextRow = 1;
                        break;
                      case "End":
                        nextColumn = 8;
                        if (event.ctrlKey || event.metaKey) nextRow = 8;
                        break;
                      default:
                        return;
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    choose(nextColumn, nextRow);
                    cells.current[(nextRow - 1) * 8 + nextColumn - 1]?.focus();
                  }}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-columns`} className="text-xs">
            Columns
          </Label>
          <Input
            id={`${id}-columns`}
            type="number"
            size="xs"
            min={1}
            max={20}
            step={1}
            value={size.columns}
            disabled={disabled}
            aria-invalid={!Number.isInteger(columns) || columns < 1 || columns > 20}
            onChange={(event) => setSize((previous) => ({ ...previous, columns: event.target.value }))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-rows`} className="text-xs">
            Rows
          </Label>
          <Input
            id={`${id}-rows`}
            type="number"
            size="xs"
            min={1}
            max={20}
            step={1}
            value={size.rows}
            disabled={disabled}
            aria-invalid={!Number.isInteger(rows) || rows < 1 || rows > 20}
            onChange={(event) => setSize((previous) => ({ ...previous, rows: event.target.value }))}
          />
        </div>
      </div>
      <p className="text-[11px] leading-4 text-muted-foreground">1–20 each · First row is a header.</p>
      {(error || !valid) && (
        <p role="alert" className="text-[13px] text-destructive">
          {error || "Enter whole numbers from 1 to 20 for columns and rows."}
        </p>
      )}
      <div className="flex justify-between gap-2">
        <BackButton label="Back to blocks" onClick={onBack} />
        <Button size="xs" disabled={disabled || !valid} onClick={() => onInsert(columns, rows)}>
          {valid ? `Insert ${columns} × ${rows}` : "Insert table"}
        </Button>
      </div>
    </div>
  );
}

/** One insertion menu serves both the toolbar and the inline Add a block control. */
export function BlogBlockMenu({
  editor,
  disabled = false,
  onUploadImage,
  onDeleteImage,
  imageRequest = 0,
  onImageRequestHandled,
  atEnd = false,
  blockPosition,
  onOpenChange,
}: Props & { atEnd?: boolean; blockPosition?: number; onOpenChange?: (open: boolean) => void }) {
  const id = useId();
  const inline = blockPosition !== undefined;
  const [open, setOpen] = useState(false);
  const [imageMode, setImageMode] = useState(false);
  const [tableMode, setTableMode] = useState(false);
  const [linkMode, setLinkMode] = useState(false);
  const [workflowMode, setWorkflowMode] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadedImage, setUploadedImage] = useState<BlogImage | null>(null);
  const [uploading, setUploading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const [alt, setAlt] = useState("");
  const [caption, setCaption] = useState("");
  const [error, setError] = useState("");
  const [editingImage, setEditingImage] = useState(false);
  const keepEditorFocus = useRef(false);
  const menu = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadToken = useRef(0);
  const uploadedImageRef = useRef<BlogImage | null>(null);
  const onDeleteImageRef = useRef(onDeleteImage);
  onDeleteImageRef.current = onDeleteImage;
  const pendingInsertion = useRef<ReturnType<typeof captureBlogInsertion> | null>(null);
  const hasPendingImage = imageMode && !editingImage && (file !== null || uploadedImage !== null || uploading);
  const busy = uploading || cancelling;
  useEffect(() => {
    uploadedImageRef.current = uploadedImage;
  }, [uploadedImage]);
  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(
    () => () => {
      uploadToken.current += 1;
      const orphan = uploadedImageRef.current;
      uploadedImageRef.current = null;
      if (orphan) void onDeleteImageRef.current?.(orphan);
      pendingInsertion.current?.dispose();
    },
    [],
  );
  function resetImageState() {
    uploadToken.current += 1;
    setFile(null);
    setUploadedImage(null);
    uploadedImageRef.current = null;
    setUploading(false);
    setDraggingFile(false);
    if (fileInput.current) fileInput.current.value = "";
  }
  async function deleteUploaded(image: BlogImage | null) {
    if (!image) return;
    try {
      await onDeleteImageRef.current?.(image);
    } catch {
      // Best-effort cleanup so cancel/remove never traps the user.
    }
  }
  function startUpload(next: File) {
    const token = ++uploadToken.current;
    setUploadedImage(null);
    uploadedImageRef.current = null;
    setUploading(true);
    setError("");
    void onUploadImage(next)
      .then((image) => {
        if (uploadToken.current !== token) {
          if (image) void deleteUploaded(image);
          return;
        }
        setUploading(false);
        if (!image) {
          setError("Couldn’t upload the image. Retry or choose another file.");
          return;
        }
        uploadedImageRef.current = image;
        setUploadedImage(image);
      })
      .catch(() => {
        if (uploadToken.current !== token) return;
        setUploading(false);
        setError("Couldn’t upload the image. Retry or choose another file.");
      });
  }
  function pickFile(next: File | null) {
    const previous = uploadedImageRef.current;
    if (!next) {
      resetImageState();
      setError("");
      void deleteUploaded(previous);
      return;
    }
    if (next.type && !ACCEPTED_IMAGE_TYPES.has(next.type)) {
      setError("Choose a JPEG, PNG, or WebP image.");
      return;
    }
    if (previous) {
      uploadedImageRef.current = null;
      void deleteUploaded(previous);
    }
    setFile(next);
    startUpload(next);
  }
  function clearInsertion() {
    pendingInsertion.current?.dispose();
    pendingInsertion.current = null;
  }
  function changeOpen(value: boolean) {
    setOpen(value);
    onOpenChange?.(value);
    if (!value) clearInsertion();
  }
  async function cancelImage(mode: "close" | "back") {
    const previous = uploadedImageRef.current;
    resetImageState();
    setError("");
    if (previous) {
      setCancelling(true);
      await deleteUploaded(previous);
      setCancelling(false);
    }
    if (mode === "back") {
      setImageMode(false);
      setTableMode(false);
      setLinkMode(false);
      setWorkflowMode(false);
      requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>("button")?.focus());
    } else {
      changeOpen(false);
    }
  }
  function backToBlocks() {
    setImageMode(false);
    setTableMode(false);
    setLinkMode(false);
    setWorkflowMode(false);
    setError("");
    requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>("button")?.focus());
  }
  useEffect(() => {
    if (!imageRequest || !editor) return;
    clearInsertion();
    pendingInsertion.current = captureBlogInsertion(editor);
    resetImageState();
    setEditingImage(true);
    setAlt(String(editor.getAttributes("image").alt ?? ""));
    setCaption(String(editor.getAttributes("image").caption ?? ""));
    setError("");
    setImageMode(true);
    setTableMode(false);
    setLinkMode(false);
    setWorkflowMode(false);
    setOpen(true);
    onImageRequestHandled?.();
  }, [imageRequest, editor, onImageRequestHandled]);
  function insert(type: string) {
    if (!editor || editor.isDestroyed || !editor.isEditable || disabled) return;
    if (type === "table") {
      pendingInsertion.current ??= captureBlogInsertion(editor, atEnd, blockPosition);
      setError("");
      setTableMode(true);
      return;
    }
    const content = { type: "paragraph" };
    const node =
      type === "bulletList" || type === "orderedList" || type === "taskList"
        ? {
            type,
            content: [
              {
                type: type === "taskList" ? "taskItem" : "listItem",
                ...(type === "taskList" ? { attrs: { checked: false } } : {}),
                content: [content],
              },
            ],
          }
        : type === "blockquote"
          ? { type, content: [content] }
          : type === "heading2" || type === "heading3"
            ? { type: "heading", attrs: { level: type === "heading2" ? 2 : 3 } }
            : { type };
    try {
      const insertion = pendingInsertion.current ?? captureBlogInsertion(editor, atEnd, blockPosition);
      const inserted = insertion.insert(node);
      if (!inserted) {
        setError("Couldn’t insert the block. Select a place in the article and try again.");
        return;
      }
      keepEditorFocus.current = true;
      editor.commands.focus();
      changeOpen(false);
    } catch {
      setError("Couldn’t insert the block. Select a place in the article and try again.");
    }
  }
  function insertTable(columns: number, rows: number) {
    if (!editor || editor.isDestroyed || !editor.isEditable || disabled) return;
    try {
      const table = createBlogTable(editor, columns, rows);
      const insertion = pendingInsertion.current ?? captureBlogInsertion(editor, atEnd, blockPosition);
      if (!insertion.insert(table)) {
        setError("Couldn’t insert the table. Select a place in the article and try again.");
        return;
      }
      keepEditorFocus.current = true;
      editor.commands.focus();
      changeOpen(false);
    } catch {
      setError("Couldn’t insert the table. Choose 1–20 columns and rows and try again.");
    }
  }
  return (
    <Popover.Root
      open={open}
      onOpenChange={(value) => {
        if (!value && (busy || hasPendingImage)) return;
        clearInsertion();
        changeOpen(value);
        if (value) {
          if (editor) pendingInsertion.current = captureBlogInsertion(editor, atEnd, blockPosition);
          resetImageState();
          setImageMode(false);
          setTableMode(false);
          setLinkMode(false);
          setWorkflowMode(false);
          setError("");
        }
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Popover.Trigger asChild>
            <Button
              size={inline ? "icon-xs" : atEnd ? "sm" : "xs"}
              variant="ghost"
              disabled={disabled || !editor}
              className={inline ? "text-muted-foreground" : atEnd ? styles.addBlock : styles.addContent}
              aria-label={inline ? "Add block here" : atEnd ? "Add a block" : "Add content"}
              onMouseDown={(event) => event.preventDefault()}
            >
              <Plus aria-hidden="true" />
              {!inline && (atEnd ? "Add a block" : "Add")}
            </Button>
          </Popover.Trigger>
        </TooltipTrigger>
        <TooltipContent>{inline ? "Add block here" : atEnd ? "Add a block" : "Add content"}</TooltipContent>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          ref={menu}
          align="start"
          sideOffset={8}
          collisionPadding={16}
          className={
            tableMode
              ? `${menuClass} w-60 max-w-[calc(100vw-32px)] p-2.5`
              : imageMode
                ? `${menuClass} w-[360px] max-w-[calc(100vw-32px)] p-4`
                : workflowMode
                  ? "z-50 flex max-h-[min(76vh,var(--radix-popover-content-available-height))] w-[400px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg"
                  : linkMode
                    ? `${menuClass} w-80 max-w-[calc(100vw-32px)] space-y-3 p-3`
                    : `${menuClass} w-48 max-w-[calc(100vw-32px)]`
          }
          onInteractOutside={(event) => {
            if (
              hasPendingImage ||
              busy ||
              (workflowMode &&
                event.target instanceof Element &&
                Boolean(event.target.closest('[data-slot="select-content"]')))
            ) {
              event.preventDefault();
            }
          }}
          onPointerDownOutside={(event) => {
            if (
              hasPendingImage ||
              busy ||
              (workflowMode &&
                event.target instanceof Element &&
                Boolean(event.target.closest('[data-slot="select-content"]')))
            ) {
              event.preventDefault();
            }
          }}
          onEscapeKeyDown={(event) => {
            if (hasPendingImage || busy) event.preventDefault();
          }}
          onFocusOutside={(event) => {
            if (imageMode || tableMode || linkMode || workflowMode) event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            if (keepEditorFocus.current) {
              event.preventDefault();
              keepEditorFocus.current = false;
            }
          }}
        >
          {linkMode && editor ? (
            <BlogEditorLinkForm
              editor={editor}
              onClose={() => {
                keepEditorFocus.current = true;
                changeOpen(false);
              }}
              onInsert={
                inline || atEnd
                  ? (href, text) => {
                      const insertion = pendingInsertion.current;
                      if (!insertion || disabled) return false;
                      return insertion.insert({
                        type: "paragraph",
                        content: [
                          {
                            type: "text",
                            text,
                            marks: [
                              {
                                type: "link",
                                attrs: { href, target: "_blank", rel: "noopener noreferrer" },
                              },
                            ],
                          },
                        ],
                      });
                    }
                  : undefined
              }
            />
          ) : tableMode ? (
            <BlogTablePicker
              disabled={disabled || !editor?.isEditable}
              error={error}
              onInsert={insertTable}
              onBack={backToBlocks}
            />
          ) : workflowMode ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div className="flex items-center gap-1.5">
                  <BackButton label="Back to blocks" onClick={backToBlocks} className="-ml-1.5" />
                  <p className="text-sm font-semibold text-foreground">Insert workflow recipe</p>
                </div>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      className="-mr-1 text-muted-foreground"
                      aria-label="Close"
                      onClick={() => changeOpen(false)}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Close</TooltipContent>
                </Tooltip>
              </div>
              {error && (
                <p
                  role="alert"
                  className="shrink-0 border-b border-border bg-destructive/5 px-4 py-2 text-xs text-destructive"
                >
                  {error}
                </p>
              )}
              <WorkflowRecipeForm
                compact
                submitLabel="Insert workflow"
                disabled={disabled || !editor?.isEditable}
                onCancel={() => changeOpen(false)}
                onSubmit={(value) => {
                  if (!editor || editor.isDestroyed || !editor.isEditable || disabled) return;
                  setError("");
                  const insertion = pendingInsertion.current ?? captureBlogInsertion(editor, atEnd, blockPosition);
                  pendingInsertion.current = insertion;
                  const inserted = insertion.insert({
                    type: "workflowRecipe",
                    attrs: value,
                  });
                  if (!inserted) {
                    setError("Couldn’t insert the workflow recipe. Select a place in the article and try again.");
                    return;
                  }
                  keepEditorFocus.current = true;
                  editor.commands.focus();
                  changeOpen(false);
                }}
              />
            </div>
          ) : imageMode ? (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
                <div className="flex items-center gap-1.5">
                  {!editingImage && (
                    <BackButton
                      label="Back to blocks"
                      disabled={busy}
                      onClick={() => {
                        void cancelImage("back");
                      }}
                      className="-ml-1.5"
                    />
                  )}
                  <p className="text-sm font-semibold text-foreground">
                    {editingImage ? "Edit image" : "Insert image"}
                  </p>
                </div>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      className="-mr-1 text-muted-foreground"
                      aria-label={hasPendingImage ? "Cancel and delete uploaded image" : "Close"}
                      disabled={busy}
                      onClick={() => {
                        void cancelImage("close");
                      }}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{hasPendingImage ? "Cancel & delete image" : "Close"}</TooltipContent>
                </Tooltip>
              </div>
              {!editingImage && (
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-foreground" htmlFor={`${id}-image`}>
                    Article image
                  </Label>
                  <input
                    ref={fileInput}
                    id={`${id}-image`}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={busy}
                    className="sr-only"
                    onChange={(event) => {
                      const next = event.target.files?.[0] ?? null;
                      event.target.value = "";
                      if (next) pickFile(next);
                    }}
                  />
                  {file && previewUrl ? (
                    <div
                      className={`flex items-center gap-2.5 rounded-lg border p-2 transition-colors ${
                        draggingFile ? "border-primary bg-primary/5" : "border-border bg-muted/40"
                      }`}
                      onDragOver={(event) => {
                        event.preventDefault();
                        if (!busy) setDraggingFile(true);
                      }}
                      onDragLeave={() => setDraggingFile(false)}
                      onDrop={(event) => {
                        event.preventDefault();
                        setDraggingFile(false);
                        if (!busy) pickFile(event.dataTransfer.files?.[0] ?? null);
                      }}
                    >
                      <img
                        src={previewUrl}
                        alt={alt.trim() || file.name}
                        className="h-12 w-14 shrink-0 rounded-md border border-border bg-card object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-foreground">{file.name}</p>
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                          {uploading ? (
                            <>
                              <Loader2 className="size-3 shrink-0 animate-spin text-primary" aria-hidden="true" />
                              <span>Uploading…</span>
                            </>
                          ) : uploadedImage ? (
                            <>
                              <Check className="size-3 shrink-0 text-primary" aria-hidden="true" />
                              <span>Uploaded · {formatImageSize(file.size)}</span>
                            </>
                          ) : (
                            <span className="text-destructive">Upload failed · {formatImageSize(file.size)}</span>
                          )}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {!uploading && !uploadedImage ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={cancelling}
                            onClick={() => startUpload(file)}
                          >
                            Retry
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={busy}
                            onClick={() => fileInput.current?.click()}
                          >
                            Replace
                          </Button>
                        )}
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              className="text-muted-foreground"
                              aria-label="Remove selected image"
                              disabled={cancelling}
                              onClick={() => pickFile(null)}
                            >
                              <X aria-hidden="true" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Remove & delete image</TooltipContent>
                        </Tooltip>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      className={`flex w-full items-center gap-3 rounded-lg border border-dashed px-3 py-3 text-left transition-colors focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60 ${
                        draggingFile
                          ? "border-primary bg-primary/5"
                          : "border-border bg-muted/30 hover:border-primary/50 hover:bg-muted/60"
                      }`}
                      onClick={() => fileInput.current?.click()}
                      onDragOver={(event) => {
                        event.preventDefault();
                        if (!busy) setDraggingFile(true);
                      }}
                      onDragLeave={() => setDraggingFile(false)}
                      onDrop={(event) => {
                        event.preventDefault();
                        setDraggingFile(false);
                        if (!busy) pickFile(event.dataTransfer.files?.[0] ?? null);
                      }}
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground">
                        <Upload className="size-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium text-foreground">Choose or drop an image</span>
                        <span className="block text-xs text-muted-foreground">JPEG, PNG or WebP · Up to 5 MiB</span>
                      </span>
                    </button>
                  )}
                </div>
              )}
              <div className="space-y-1.5">
                <FieldLabel className="text-xs font-medium text-foreground" htmlFor={`${id}-alt`} required>
                  Image description
                </FieldLabel>
                <Textarea
                  id={`${id}-alt`}
                  rows={2}
                  maxLength={500}
                  value={alt}
                  placeholder="Describe what’s shown for screen readers"
                  disabled={cancelling}
                  className="min-h-[68px] max-h-32 resize-none px-3 py-2 text-[13px] leading-snug"
                  onChange={(event) => setAlt(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-foreground" htmlFor={`${id}-caption`}>
                  Caption <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Input
                  size="sm"
                  id={`${id}-caption`}
                  maxLength={1000}
                  value={caption}
                  placeholder="Add a short caption below the image"
                  disabled={cancelling}
                  onChange={(event) => setCaption(event.target.value)}
                />
              </div>
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  loading={cancelling}
                  disabled={cancelling}
                  onClick={() => {
                    void cancelImage("close");
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  loading={uploading}
                  disabled={disabled || cancelling || !alt.trim() || (!editingImage && (!uploadedImage || uploading))}
                  onClick={() => {
                    if (!editor || editor.isDestroyed || !editor.isEditable || disabled) return;
                    if (editingImage) {
                      const updated = pendingInsertion.current?.updateImage({
                        alt: alt.trim(),
                        caption: caption.trim(),
                      });
                      clearInsertion();
                      if (!updated) {
                        setError("The original image changed. Go back, select it, and reopen its description.");
                        return;
                      }
                      keepEditorFocus.current = true;
                      editor.commands.focus();
                      changeOpen(false);
                      return;
                    }
                    if (!uploadedImage) return;
                    setError("");
                    const insertion = pendingInsertion.current ?? captureBlogInsertion(editor, atEnd, blockPosition);
                    pendingInsertion.current = insertion;
                    const inserted = insertion.insert({
                      type: "image",
                      attrs: {
                        ...uploadedImage,
                        alt: alt.trim(),
                        caption: caption.trim(),
                      },
                    });
                    if (!inserted) {
                      setError("Couldn’t insert the image. Select a place in the article and try again.");
                      return;
                    }
                    resetImageState();
                    keepEditorFocus.current = true;
                    editor.commands.focus();
                    changeOpen(false);
                  }}
                >
                  {editingImage ? "Save description" : uploading ? "Uploading…" : "Insert image"}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col [&_button]:h-9 [@media(pointer:coarse)]:[&_button]:min-h-11">
              {error && (
                <p role="alert" className="max-w-64 px-2 text-[13px] text-destructive">
                  {error}
                </p>
              )}
              <div role="group" aria-label="Style" className="flex flex-col">
                <p className="px-2 py-1.5 text-[13px] font-semibold">Style</p>
                {(
                  [
                    ["paragraph", "Text", Pilcrow],
                    ["heading2", "Heading 2", Heading2],
                    ["heading3", "Heading 3", Heading3],
                    ["bulletList", "Bullet list", List],
                    ["orderedList", "Numbered list", ListOrdered],
                    ["taskList", "Checklist", ListChecks],
                    ["blockquote", "Quote", Quote],
                    ["codeBlock", "Code block", SquareCode],
                  ] as const
                ).map(([type, label, Icon]) => (
                  <EditorMenuItem key={type} aria-label={`Insert ${label.toLowerCase()}`} onClick={() => insert(type)}>
                    <Icon aria-hidden="true" />
                    {label}
                  </EditorMenuItem>
                ))}
              </div>
              <Separator className="my-2" />
              <div role="group" aria-label="Insert" className="flex flex-col">
                <p className="px-2 py-1.5 text-[13px] font-semibold">Insert</p>
                <EditorMenuItem
                  aria-label="Insert link"
                  onClick={() => {
                    setLinkMode(true);
                    requestAnimationFrame(() => menu.current?.querySelector<HTMLInputElement>("input")?.focus());
                  }}
                >
                  <Link2 aria-hidden="true" />
                  Link
                </EditorMenuItem>
                {(
                  [
                    ["table", "Table", Table2],
                    ["horizontalRule", "Divider", Minus],
                  ] as const
                ).map(([type, label, Icon]) => (
                  <EditorMenuItem key={type} aria-label={`Insert ${label.toLowerCase()}`} onClick={() => insert(type)}>
                    <Icon aria-hidden="true" />
                    {label}
                  </EditorMenuItem>
                ))}
                <EditorMenuItem
                  aria-label="Insert workflow recipe"
                  onClick={() => {
                    if (editor) pendingInsertion.current ??= captureBlogInsertion(editor, atEnd, blockPosition);
                    setError("");
                    setWorkflowMode(true);
                  }}
                >
                  <Workflow aria-hidden="true" />
                  Workflow recipe
                </EditorMenuItem>
              </div>
              <Separator className="my-2" />
              <div role="group" aria-label="Upload" className="flex flex-col">
                <p className="px-2 py-1.5 text-[13px] font-semibold">Upload</p>
                <EditorMenuItem
                  onClick={() => {
                    const selected = !inline && !atEnd && !!editor?.isActive("image");
                    if (editor) pendingInsertion.current ??= captureBlogInsertion(editor, atEnd, blockPosition);
                    resetImageState();
                    setEditingImage(selected);
                    setAlt(selected ? String(editor?.getAttributes("image").alt ?? "") : "");
                    setCaption(selected ? String(editor?.getAttributes("image").caption ?? "") : "");
                    setError("");
                    setImageMode(true);
                  }}
                >
                  <ImagePlus aria-hidden="true" />
                  Image
                </EditorMenuItem>
              </div>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function BlogFormattingToolbar({
  editor,
  disabled = false,
  onUploadImage,
  onDeleteImage,
  imageRequest,
  onImageRequestHandled,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [highlightOpen, setHighlightOpen] = useState(false);
  const returnToText = useRef(false);
  const toolbar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = toolbar.current;
    if (!root) return;
    function updateEntry() {
      const buttons = Array.from(root!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      const visible = buttons.filter((button) => button.getClientRects().length);
      const entry =
        visible.find((button) => button === document.activeElement) ??
        visible.find((button) => button.tabIndex === 0) ??
        visible[0];
      buttons.forEach((button) => {
        button.tabIndex = button === entry ? 0 : -1;
      });
    }
    updateEntry();
    const observer = new ResizeObserver(updateEntry);
    observer.observe(root);
    root.addEventListener("focusin", updateEntry);
    return () => {
      observer.disconnect();
      root.removeEventListener("focusin", updateEntry);
    };
  }, [editor, expanded, disabled]);
  useEffect(() => {
    if (!editor || disabled) return;
    const element = editor.view.dom;
    function openLink(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && editor?.isEditable) {
        event.preventDefault();
        setLinkOpen(true);
      }
    }
    element.addEventListener("keydown", openLink);
    return () => element.removeEventListener("keydown", openLink);
  }, [editor, disabled]);
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      undo: current?.can().undo(),
      redo: current?.can().redo(),
      highlightColor: current?.isActive("highlight")
        ? String(current.getAttributes("highlight").color ?? BLOG_HIGHLIGHT_COLORS[4][1])
        : null,
      canHighlight: current?.can().setMark("highlight"),
      active: Object.fromEntries(
        [
          "bold",
          "italic",
          "underline",
          "strike",
          "highlight",
          "superscript",
          "subscript",
          "code",
          "codeBlock",
          "blockquote",
        ].map((name) => [name, current?.isActive(name)]),
      ),
      align: String(
        current?.getAttributes("paragraph").textAlign ?? current?.getAttributes("heading").textAlign ?? "left",
      ),
    }),
  });
  const unavailable = disabled || !editor;
  function control(
    label: string,
    icon: ReactNode,
    run: () => void,
    active?: boolean,
    blocked = false,
    shortcut?: string,
  ) {
    return (
      <Tooltip key={label}>
        <TooltipTrigger asChild>
          <Button
            className={styles.formatButton}
            size="icon-xs"
            variant="ghost"
            aria-label={label}
            aria-pressed={active}
            aria-disabled={unavailable || blocked}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (!unavailable && !blocked) run();
            }}
          >
            {icon}
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {label}
          {shortcut ? ` (${shortcut})` : ""}
          {blocked ? " — no history available" : ""}
        </TooltipContent>
      </Tooltip>
    );
  }
  function menu(label: string, icon: ReactNode, options: [string, () => void, ReactNode?][] | ReactNode) {
    return (
      <Popover.Root>
        <Tooltip>
          <TooltipTrigger asChild>
            <Popover.Trigger asChild>
              <Button size="xs" variant="ghost" className={styles.formatMenu} disabled={unavailable} aria-label={label}>
                {icon}
                <ChevronDown aria-hidden="true" className="size-3" />
              </Button>
            </Popover.Trigger>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
        <Popover.Portal>
          <Popover.Content sideOffset={8} collisionPadding={16} className={menuClass}>
            <div className="flex flex-col">
              {Array.isArray(options)
                ? (options as [string, () => void, ReactNode?][]).map(([name, run, itemIcon]) => (
                    <Popover.Close key={name} asChild>
                      <EditorMenuItem onClick={run}>
                        {itemIcon}
                        {name}
                      </EditorMenuItem>
                    </Popover.Close>
                  ))
                : options}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    );
  }
  return (
    <div
      ref={toolbar}
      className={styles.formatting}
      data-expanded={expanded}
      role="toolbar"
      aria-label="Article formatting"
      onKeyDown={(event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const buttons = Array.from(
          toolbar.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [],
        ).filter((button) => button.getClientRects().length);
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (index < 0) return;
        event.preventDefault();
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
        buttons.forEach((button, i) => {
          button.tabIndex = i === next ? 0 : -1;
        });
        buttons[next]?.focus();
      }}
    >
      <div className={styles.formatGroup} data-extra="true">
        {control("Undo", <Undo2 />, () => editor?.chain().focus().undo().run(), undefined, !state?.undo, "Ctrl/Cmd+Z")}
        {control(
          "Redo",
          <Redo2 />,
          () => editor?.chain().focus().redo().run(),
          undefined,
          !state?.redo,
          "Ctrl/Cmd+Shift+Z",
        )}
      </div>
      <span className={styles.separator} data-extra="true" />
      <div className={styles.formatGroup}>
        {menu("Text style", <Heading />, <BlogHeadingMenuItems editor={editor} />)}
        <div data-extra="true">
          {menu("List options", <List />, [
            ["Bullet list", () => editor?.chain().focus().toggleBulletList().run()],
            ["Numbered list", () => editor?.chain().focus().toggleOrderedList().run()],
            ["Checklist", () => editor?.chain().focus().toggleList("taskList", "taskItem").run()],
          ])}
        </div>
        <div data-extra="true" className={styles.formatGroup}>
          {control(
            "Quote",
            <Quote />,
            () => editor?.chain().focus().toggleBlockquote().run(),
            state?.active.blockquote,
          )}
          {control(
            "Code block",
            <SquareCode />,
            () => editor?.chain().focus().toggleCodeBlock().run(),
            state?.active.codeBlock,
          )}
        </div>
      </div>
      <span className={styles.separator} data-extra="true" />
      <div className={styles.formatGroup}>
        {control(
          "Bold",
          <Bold />,
          () => editor?.chain().focus().toggleBold().run(),
          state?.active.bold,
          false,
          "Ctrl/Cmd+B",
        )}
        {control(
          "Italic",
          <Italic />,
          () => editor?.chain().focus().toggleItalic().run(),
          state?.active.italic,
          false,
          "Ctrl/Cmd+I",
        )}
        <div data-extra="true" className={styles.formatGroup}>
          {control(
            "Strikethrough",
            <Strikethrough />,
            () => editor?.chain().focus().toggleStrike().run(),
            state?.active.strike,
          )}
          {control("Inline code", <CodeXml />, () => editor?.chain().focus().toggleCode().run(), state?.active.code)}
          {control(
            "Underline",
            <Underline />,
            () => editor?.chain().focus().toggleUnderline().run(),
            state?.active.underline,
            false,
            "Ctrl/Cmd+U",
          )}
          <Popover.Root open={highlightOpen && !unavailable} onOpenChange={setHighlightOpen}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Popover.Trigger asChild>
                  <Button
                    aria-label="Highlight text"
                    aria-pressed={state?.active.highlight}
                    disabled={unavailable || !state?.canHighlight}
                    className={styles.formatButton}
                    size="icon-xs"
                    variant="ghost"
                    onMouseDown={(event) => event.preventDefault()}
                  >
                    <Highlighter />
                  </Button>
                </Popover.Trigger>
              </TooltipTrigger>
              <TooltipContent>Highlight color</TooltipContent>
            </Tooltip>
            <Popover.Portal>
              <Popover.Content
                aria-label="Highlight color"
                sideOffset={8}
                collisionPadding={12}
                className="z-[70] w-max max-w-[var(--radix-popover-content-available-width)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-2 text-foreground shadow-lg"
                onCloseAutoFocus={(event) => {
                  if (returnToText.current) {
                    event.preventDefault();
                    if (editor && !editor.isDestroyed) editor.view.focus();
                    returnToText.current = false;
                  }
                }}
              >
                <BlogColorPalette
                  colors={BLOG_HIGHLIGHT_COLORS}
                  label="Highlight"
                  separateClear
                  value={state?.highlightColor ?? null}
                  disabled={unavailable}
                  onChange={(color) => {
                    if (!editor || editor.isDestroyed || !editor.isEditable || unavailable) return;
                    const chain = editor.chain().focus();
                    const applied = color
                      ? chain.setMark("highlight", { color }).run()
                      : chain.unsetMark("highlight").run();
                    if (applied) {
                      returnToText.current = true;
                      setHighlightOpen(false);
                    }
                  }}
                />
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
        <Popover.Root
          open={linkOpen}
          onOpenChange={(open) => {
            setLinkOpen(open);
          }}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Popover.Trigger asChild>
                <Button
                  aria-label="Insert or edit link"
                  aria-keyshortcuts="Control+k Meta+k"
                  onMouseDown={(event) => event.preventDefault()}
                  disabled={unavailable}
                  className={styles.formatButton}
                  size="icon-xs"
                  variant="ghost"
                >
                  <Link2 />
                </Button>
              </Popover.Trigger>
            </TooltipTrigger>
            <TooltipContent>Link (Ctrl / Cmd + K)</TooltipContent>
          </Tooltip>
          <Popover.Portal>
            <Popover.Content
              sideOffset={8}
              collisionPadding={16}
              className={`${menuClass} w-80 space-y-3 p-4`}
              onCloseAutoFocus={(event) => {
                if (returnToText.current) {
                  event.preventDefault();
                  returnToText.current = false;
                }
              }}
            >
              {editor && (
                <BlogEditorLinkForm
                  editor={editor}
                  onClose={() => {
                    returnToText.current = true;
                    setLinkOpen(false);
                  }}
                />
              )}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
      <span className={styles.separator} data-extra="true" />
      <div className={styles.formatGroup} data-extra="true">
        {control(
          "Superscript",
          <Superscript />,
          () => editor?.chain().focus().toggleMark("superscript").run(),
          state?.active.superscript,
        )}
        {control(
          "Subscript",
          <Subscript />,
          () => editor?.chain().focus().toggleMark("subscript").run(),
          state?.active.subscript,
        )}
      </div>
      <span className={styles.separator} data-extra="true" />
      <div className={styles.formatGroup} data-extra="true">
        {(
          [
            ["left", AlignLeft],
            ["center", AlignCenter],
            ["right", AlignRight],
            ["justify", AlignJustify],
          ] as const
        ).map(([align, Icon]) =>
          control(
            align === "justify" ? "Justify" : `Align ${align}`,
            <Icon />,
            () => {
              editor
                ?.chain()
                .focus()
                .updateAttributes("heading", { textAlign: align })
                .updateAttributes("paragraph", { textAlign: align })
                .run();
            },
            state?.align === align,
          ),
        )}
      </div>
      <span className={styles.separator} data-extra="true" />
      <Button
        className={styles.moreFormatting}
        variant="ghost"
        size="icon-sm"
        aria-label="More formatting"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <MoreHorizontal />
      </Button>
      <BlogBlockMenu
        editor={editor}
        disabled={disabled}
        onUploadImage={onUploadImage}
        onDeleteImage={onDeleteImage}
        imageRequest={imageRequest}
        onImageRequestHandled={onImageRequestHandled}
      />
    </div>
  );
}

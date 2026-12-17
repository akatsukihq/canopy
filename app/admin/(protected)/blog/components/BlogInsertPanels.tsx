"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CircleCheck, CloudUpload, CornerUpLeft, ImageUp, LoaderCircle, RotateCw, Trash2, X } from "lucide-react";
import type { BlogImage } from "@/lib/blog/document";
import {
  Button,
  FieldLabel,
  Input,
  Label,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import type {
  RichBlockMenuCustomViewProps,
  RichBlockMenuCustomViews,
} from "@/components/rich-editor/RichFormattingToolbar";
import { WorkflowRecipeForm } from "./BlogWorkflowView";

const ACCEPTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function formatImageSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function BlogImageInsertPanel({
  editor,
  atEnd,
  blockPosition,
  getInsertion,
  close,
  back,
  disabled,
  editingExisting,
  onUploadImage,
  onDeleteImage,
  onBusyChange,
}: RichBlockMenuCustomViewProps & {
  disabled: boolean;
  editingExisting: boolean;
  onUploadImage: (file: File) => Promise<BlogImage | null>;
  onDeleteImage?: (image: BlogImage) => Promise<void>;
  onBusyChange: (locked: boolean) => void;
}) {
  const id = useId();
  const inline = blockPosition !== undefined;
  const editingImage = editingExisting || (!inline && !atEnd && editor.isActive("image"));
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadedImage, setUploadedImage] = useState<BlogImage | null>(null);
  const [uploading, setUploading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const [alt, setAlt] = useState(() => (editingImage ? String(editor.getAttributes("image").alt ?? "") : ""));
  const [caption, setCaption] = useState(() =>
    editingImage ? String(editor.getAttributes("image").caption ?? "") : "",
  );
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadToken = useRef(0);
  const uploadedImageRef = useRef<BlogImage | null>(null);
  const onDeleteImageRef = useRef(onDeleteImage);
  onDeleteImageRef.current = onDeleteImage;
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;

  const hasPendingImage = !editingImage && (file !== null || uploadedImage !== null || uploading);
  const busy = uploading || cancelling;

  useEffect(() => {
    onBusyChangeRef.current(busy || hasPendingImage);
  }, [busy, hasPendingImage]);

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
      onBusyChangeRef.current(false);
      const orphan = uploadedImageRef.current;
      uploadedImageRef.current = null;
      if (orphan) void onDeleteImageRef.current?.(orphan);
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

  async function cancelImage(mode: "close" | "back") {
    const previous = uploadedImageRef.current;
    resetImageState();
    setError("");
    if (previous) {
      setCancelling(true);
      await deleteUploaded(previous);
      setCancelling(false);
    }
    onBusyChangeRef.current(false);
    if (mode === "back") back();
    else close(false);
  }

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {!editingImage && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="-ml-1 text-muted-foreground"
                  aria-label="Back to blocks"
                  disabled={busy}
                  onClick={() => {
                    void cancelImage("back");
                  }}
                >
                  <CornerUpLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Back to blocks</TooltipContent>
            </Tooltip>
          )}
          <p className="text-sm font-semibold text-foreground">{editingImage ? "Edit image" : "Insert image"}</p>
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
              <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{hasPendingImage ? "Cancel & delete image" : "Close"}</TooltipContent>
        </Tooltip>
      </div>
      {!editingImage && (
        <div>
          <input
            ref={fileInput}
            id={`${id}-image`}
            aria-label="Article image"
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
              className={`flex items-center gap-3 rounded-lg transition-colors ${
                draggingFile ? "bg-primary/5 p-1.5 ring-1 ring-primary/40" : "py-0.5"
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
                className="h-12 w-14 shrink-0 rounded-lg border border-border/70 bg-muted/30 object-cover"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-foreground">{file.name}</p>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                  {uploading ? (
                    <>
                      <LoaderCircle
                        className="size-3.5 shrink-0 animate-spin text-primary"
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                      <span>Uploading…</span>
                    </>
                  ) : uploadedImage ? (
                    <>
                      <CircleCheck className="size-3.5 shrink-0 text-primary" strokeWidth={2} aria-hidden="true" />
                      <span>Uploaded · {formatImageSize(file.size)}</span>
                    </>
                  ) : (
                    <span className="text-destructive">Upload failed · {formatImageSize(file.size)}</span>
                  )}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                {!uploading && !uploadedImage ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="text-muted-foreground"
                        aria-label="Retry upload"
                        disabled={cancelling}
                        onClick={() => startUpload(file)}
                      >
                        <RotateCw className="size-4" strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Retry upload</TooltipContent>
                  </Tooltip>
                ) : (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="text-muted-foreground"
                        aria-label="Replace image"
                        disabled={busy}
                        onClick={() => fileInput.current?.click()}
                      >
                        <CloudUpload className="size-4" strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Replace image</TooltipContent>
                  </Tooltip>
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
                      <Trash2 className="size-4" strokeWidth={1.75} aria-hidden="true" />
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
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-card text-muted-foreground">
                <ImageUp className="size-4" strokeWidth={1.75} aria-hidden="true" />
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
            if (editor.isDestroyed || !editor.isEditable || disabled) return;
            if (editingImage) {
              const updated = getInsertion().updateImage({
                alt: alt.trim(),
                caption: caption.trim(),
              });
              if (!updated) {
                setError("The original image changed. Go back, select it, and reopen its description.");
                return;
              }
              close(true);
              return;
            }
            if (!uploadedImage) return;
            setError("");
            const inserted = getInsertion().insert({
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
            uploadedImageRef.current = null;
            resetImageState();
            onBusyChangeRef.current(false);
            close(true);
          }}
        >
          {editingImage ? "Save description" : uploading ? "Uploading…" : "Insert image"}
        </Button>
      </div>
    </div>
  );
}

function BlogWorkflowInsertPanel({
  editor,
  getInsertion,
  close,
  back,
  disabled,
}: RichBlockMenuCustomViewProps & { disabled: boolean }) {
  const [error, setError] = useState("");
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                className="-ml-1 text-muted-foreground"
                aria-label="Back to blocks"
                onClick={back}
              >
                <CornerUpLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Back to blocks</TooltipContent>
          </Tooltip>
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
              onClick={() => close(false)}
            >
              <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Close</TooltipContent>
        </Tooltip>
      </div>
      {error && (
        <p role="alert" className="shrink-0 border-b border-border bg-destructive/5 px-4 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      <WorkflowRecipeForm
        compact
        submitLabel="Insert workflow"
        disabled={disabled || !editor.isEditable}
        onCancel={() => close(false)}
        onSubmit={(value) => {
          if (editor.isDestroyed || !editor.isEditable || disabled) return;
          setError("");
          const inserted = getInsertion().insert({
            type: "workflowRecipe",
            attrs: value,
          });
          if (!inserted) {
            setError("Couldn’t insert the workflow recipe. Select a place in the article and try again.");
            return;
          }
          close(true);
        }}
      />
    </div>
  );
}

export function useBlogInsertCustomViews({
  disabled = false,
  onUploadImage,
  onDeleteImage,
  imageRequest = 0,
  onImageRequestHandled,
}: {
  disabled?: boolean;
  onUploadImage: (file: File) => Promise<BlogImage | null>;
  onDeleteImage?: (image: BlogImage) => Promise<void>;
  imageRequest?: number;
  onImageRequestHandled?: () => void;
}): RichBlockMenuCustomViews {
  const [imageLocked, setImageLocked] = useState(false);
  const [editingRequested, setEditingRequested] = useState(false);

  return {
    image: {
      preventDismiss: imageLocked,
      openRequest: imageRequest,
      onOpenRequestHandled: () => {
        setEditingRequested(true);
        onImageRequestHandled?.();
      },
      render: (props) => (
        <BlogImageInsertPanel
          {...props}
          disabled={disabled}
          editingExisting={editingRequested}
          onUploadImage={onUploadImage}
          onDeleteImage={onDeleteImage}
          onBusyChange={setImageLocked}
          close={(focusEditor) => {
            setEditingRequested(false);
            props.close(focusEditor);
          }}
          back={() => {
            setEditingRequested(false);
            props.back();
          }}
        />
      ),
    },
    workflow: {
      render: (props) => <BlogWorkflowInsertPanel {...props} disabled={disabled} />,
    },
  };
}

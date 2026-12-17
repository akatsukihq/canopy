"use client";

import { useId, useRef, useState } from "react";
import { NodeViewWrapper, useEditorState, type NodeViewProps } from "@tiptap/react";
import { ImageOff, Pencil, Trash2, Upload } from "lucide-react";
import { Button, Input, Label, Popover, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/index.tsx";
import { isSafeMarkdownImageSrc } from "./markdownPaste";
import styles from "./RichEditor.module.css";

const ACCEPTED_LOCAL_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const MAX_LOCAL_IMAGE_BYTES = 2 * 1024 * 1024;

export function readLocalImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.type && !ACCEPTED_LOCAL_IMAGE_TYPES.has(file.type)) {
      reject(new Error("Choose a PNG, JPEG, WebP, GIF, or AVIF image."));
      return;
    }
    if (file.size > MAX_LOCAL_IMAGE_BYTES) {
      reject(new Error("Choose an image up to 2 MiB so it embeds cleanly in Markdown."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that image file. Try another file."));
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      if (!isSafeMarkdownImageSrc(result)) {
        reject(new Error("Unsupported image format. Choose a PNG, JPEG, WebP, GIF, or AVIF image."));
        return;
      }
      resolve(result);
    };
    reader.readAsDataURL(file);
  });
}

export function MarkdownImageView({ editor, node, selected, updateAttributes, deleteNode }: NodeViewProps) {
  const id = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editable = useEditorState({ editor, selector: ({ editor: current }) => current.isEditable });
  const src = typeof node.attrs.src === "string" ? node.attrs.src : "";
  const alt = typeof node.attrs.alt === "string" ? node.attrs.alt : "";
  const caption = typeof node.attrs.title === "string" ? node.attrs.title : "";

  const [open, setOpen] = useState(false);
  const [draftSrc, setDraftSrc] = useState(src);
  const [draftAlt, setDraftAlt] = useState(alt);
  const [draftTitle, setDraftTitle] = useState(caption);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);

  function openEditor() {
    setDraftSrc(src);
    setDraftAlt(alt);
    setDraftTitle(caption);
    setError("");
    setOpen(true);
  }

  function handleSave() {
    const trimmedSrc = draftSrc.trim();
    if (!isSafeMarkdownImageSrc(trimmedSrc)) {
      setError("Enter a valid https://, http://, /path, ./path, or embedded image data URL.");
      return;
    }
    setLoadFailed(false);
    updateAttributes({
      src: trimmedSrc,
      alt: draftAlt.trim(),
      title: draftTitle.trim() || null,
    });
    setOpen(false);
    editor.commands.focus();
  }

  async function handleFileChange(file: File | null) {
    if (!file) return;
    setError("");
    try {
      const dataUrl = await readLocalImageAsDataUrl(file);
      setDraftSrc(dataUrl);
      if (!draftAlt.trim()) {
        setDraftAlt(file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read that image file.");
    }
  }

  const validSrc = isSafeMarkdownImageSrc(src) ? src : "";

  return (
    <NodeViewWrapper as="figure" className={styles.markdownImageFigure} contentEditable={false}>
      <Popover.Root
        open={editable && open}
        onOpenChange={(next) => {
          if (next) openEditor();
          else setOpen(false);
        }}
      >
        <div className={styles.markdownImageFrame} data-selected={selected || open}>
          {validSrc && !loadFailed ? (
            <img
              src={validSrc}
              alt={alt}
              className={styles.markdownImageImg}
              draggable={false}
              onError={() => setLoadFailed(true)}
            />
          ) : (
            <div className={styles.markdownImageFallback}>
              <ImageOff className="size-4 shrink-0" aria-hidden="true" />
              <span>{validSrc ? "Image could not be loaded." : "No image source set."}</span>
              {editable && (
                <Button type="button" size="xs" variant="outline" onClick={openEditor}>
                  Edit image
                </Button>
              )}
            </div>
          )}
          {editable && (
            <div className={styles.markdownImageActions}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Popover.Trigger asChild>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Edit image"
                      onClick={(event) => {
                        event.preventDefault();
                        openEditor();
                      }}
                    >
                      <Pencil aria-hidden="true" />
                    </Button>
                  </Popover.Trigger>
                </TooltipTrigger>
                <TooltipContent>Edit image</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    aria-label="Delete image"
                    onClick={() => {
                      deleteNode();
                      editor.commands.focus();
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Delete image</TooltipContent>
              </Tooltip>
            </div>
          )}
        </div>
        {caption && <figcaption className={styles.markdownImageCaption}>{caption}</figcaption>}
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={8}
            collisionPadding={16}
            aria-label="Edit image settings"
            className="z-50 w-80 max-w-[calc(100vw-2rem)] space-y-3 rounded-xl border border-border bg-card p-4 text-foreground shadow-lg"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold">Edit image</p>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                className="sr-only"
                aria-label="Choose local image file"
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null;
                  event.target.value = "";
                  void handleFileChange(file);
                }}
              />
              <Button type="button" size="xs" variant="outline" onClick={() => fileInputRef.current?.click()}>
                <Upload aria-hidden="true" />
                Local file
              </Button>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-src`} className="text-xs">
                Image URL
              </Label>
              <Input
                id={`${id}-src`}
                size="sm"
                value={draftSrc}
                placeholder="https://example.com/diagram.png"
                aria-invalid={!!error}
                onChange={(event) => {
                  setDraftSrc(event.target.value);
                  setError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleSave();
                  }
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-alt`} className="text-xs">
                Alt text
              </Label>
              <Input
                id={`${id}-alt`}
                size="sm"
                value={draftAlt}
                placeholder="Describe what the image shows"
                onChange={(event) => setDraftAlt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleSave();
                  }
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-title`} className="text-xs">
                Title <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id={`${id}-title`}
                size="sm"
                value={draftTitle}
                placeholder="Optional Markdown image title"
                onChange={(event) => setDraftTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleSave();
                  }
                }}
              />
            </div>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
            <div className="flex items-center justify-between gap-2 pt-1">
              <Button
                type="button"
                size="xs"
                variant="danger-subtle"
                onClick={() => {
                  setOpen(false);
                  deleteNode();
                  editor.commands.focus();
                }}
              >
                <Trash2 aria-hidden="true" />
                Delete
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" size="xs" variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="button" size="xs" onClick={handleSave}>
                  Save
                </Button>
              </div>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </NodeViewWrapper>
  );
}

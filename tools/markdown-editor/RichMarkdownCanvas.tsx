"use client";

import "katex/dist/katex.min.css";

import { type CSSProperties, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { Node as TiptapNode } from "@tiptap/core";
import { EditorContent, ReactNodeViewRenderer, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { Upload } from "lucide-react";

import { codeLowlight } from "@/lib/markdown/codeHighlight";
import { MAX_MATH_LENGTH, renderMath } from "@/lib/markdown/math";
import { richFormattingExtensions } from "@/components/rich-editor/formattingExtensions";
import { RichInlineMath, RichBlockMath } from "@/components/rich-editor/mathExtensions";
import { RichTableCell, RichTableHeader } from "@/components/rich-editor/tableEditing";
import { MarkdownImageNode } from "@/components/rich-editor/MarkdownImageNode";
import { readLocalImageAsDataUrl } from "@/components/rich-editor/MarkdownImageView";
import { RichCodeBlockView } from "@/components/rich-editor/RichCodeBlockView";
import { createCodeFenceInputRule } from "@/components/rich-editor/codeBlockExtension";
import { RichTaskItemView } from "@/components/rich-editor/RichTaskItemView";
import {
  createMarkdownClipboardParser,
  isSafeMarkdownImageSrc,
  markdownToEditorHtml,
} from "@/components/rich-editor/markdownPaste";
import { serializeRichDocToMarkdown } from "@/components/rich-editor/markdownSerialize";
import { captureEditorInsertion } from "@/components/rich-editor/editorInsertion";
import { RichFormattingToolbar } from "@/components/rich-editor/RichFormattingToolbar";
import { RichBlockControls } from "@/components/rich-editor/RichBlockControls";
import { RichTableControls } from "@/components/rich-editor/RichTableControls";
import { RichSelectionToolbar } from "@/components/rich-editor/RichSelectionToolbar";
import { RichArticleOutline } from "@/components/rich-editor/RichArticleOutline";
import richStyles from "@/components/rich-editor/RichEditor.module.css";
import highlightStyles from "@/components/content/codeHighlight.module.css";
import contentStyles from "@/components/content/content.module.css";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Input,
  Label,
  Textarea,
  TooltipProvider,
} from "@/components/ui/index.tsx";

import styles from "./MarkdownEditor.module.css";

const MarkdownCodeBlock = CodeBlockLowlight.extend({
  addInputRules() {
    return [createCodeFenceInputRule(this.type)];
  },
  addNodeView() {
    return ReactNodeViewRenderer(RichCodeBlockView);
  },
});

const parseMarkdownClipboardText = createMarkdownClipboardParser({
  minHeadingLevel: 1,
  allowImages: true,
});

function toEditorHtml(markdown: string): string {
  if (!markdown.trim()) return "<p></p>";
  return markdownToEditorHtml(markdown, { minHeadingLevel: 1, allowImages: true });
}

export interface RichMarkdownCanvasProps {
  docId: string;
  markdown: string;
  onChange: (nextMarkdown: string) => void;
  placeholder?: string;
  showOutline?: boolean;
  compact?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  toolbarLeading?: ReactNode;
  onScrollProgress?: (progress: number) => void;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
}

export function RichMarkdownCanvas({
  docId,
  markdown,
  onChange,
  placeholder = "Start writing in Markdown or use the toolbar...",
  showOutline = true,
  compact = false,
  disabled = false,
  ariaLabel = "Markdown document editor",
  toolbarLeading,
  onScrollProgress,
  scrollContainerRef,
}: RichMarkdownCanvasProps) {
  const instanceId = useId();
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const lastDocIdRef = useRef(docId);
  const lastEmittedMarkdownRef = useRef(markdown);
  const initialContentRef = useRef(toEditorHtml(markdown));

  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const pendingInsertionRef = useRef<ReturnType<typeof captureEditorInsertion> | null>(null);

  // Insert Image modal state
  const [imageDialogOpen, setImageDialogOpen] = useState(false);
  const [imageSrc, setImageSrc] = useState("");
  const [imageAlt, setImageAlt] = useState("");
  const [imageTitle, setImageTitle] = useState("");
  const [imageError, setImageError] = useState("");
  const imageFileInputRef = useRef<HTMLInputElement>(null);

  // Insert Math Block modal state
  const [mathDialogOpen, setMathDialogOpen] = useState(false);
  const [mathDraft, setMathDraft] = useState("");
  const [mathError, setMathError] = useState("");

  function clearPendingInsertion() {
    pendingInsertionRef.current?.dispose();
    pendingInsertionRef.current = null;
  }

  useEffect(() => () => clearPendingInsertion(), []);

  const editor = useEditor({
    extensions: [
      ...richFormattingExtensions.map((extension) =>
        extension instanceof TiptapNode && extension.name === "taskItem"
          ? extension.extend({
              addNodeView() {
                return ReactNodeViewRenderer(RichTaskItemView, { as: "li", attrs: { "data-type": "taskItem" } });
              },
            })
          : extension,
      ),
      StarterKit.configure({
        codeBlock: false,
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        link: { openOnClick: false },
        dropcursor: { color: "var(--success)", width: 2 },
      }),
      MarkdownCodeBlock.configure({ lowlight: codeLowlight }),
      RichInlineMath,
      RichBlockMath,
      TableKit.configure({ table: { resizable: true, cellMinWidth: 120 }, tableCell: false, tableHeader: false }),
      RichTableCell,
      RichTableHeader,
      MarkdownImageNode,
    ],
    content: initialContentRef.current,
    enablePasteRules: false,
    immediatelyRender: false,
    editable: !disabled,
    editorProps: {
      clipboardTextParser: parseMarkdownClipboardText,
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": ariaLabel,
        "aria-description": "Select text to format it. Press Alt+F10 to focus selection tools.",
        class: `${highlightStyles.highlight} ${contentStyles.content} min-h-0 outline-none [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_a]:text-primary [&_a]:underline [&_table]:w-full [&_td]:border [&_td]:border-border [&_td]:p-2 [&_th]:border [&_th]:border-border [&_th]:bg-muted [&_th]:p-2 [&_img]:max-w-full [&_img]:h-auto`,
      },
    },
    onUpdate: ({ editor: changed }) => {
      const next = serializeRichDocToMarkdown(changed.getJSON());
      lastEmittedMarkdownRef.current = next;
      onChangeRef.current(next);
    },
  });

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  // Cursor-safe bidirectional Markdown sync: only update editor DOM when switching docs
  // or when Markdown changed outside the rich editor (Source/Split/Compare/template/import/share).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const docChanged = docId !== lastDocIdRef.current;
    const externalChange = markdown !== lastEmittedMarkdownRef.current;
    if (!docChanged && !externalChange) return;

    lastDocIdRef.current = docId;
    lastEmittedMarkdownRef.current = markdown;
    editor.commands.setContent(toEditorHtml(markdown), { emitUpdate: false });
  }, [editor, docId, markdown]);

  const isEmpty = useEditorState({
    editor,
    selector: ({ editor: current }) => (current ? current.isEmpty : !markdown.trim()),
  });

  function handleAttachScroll(node: HTMLDivElement | null) {
    setScrollElement(node);
    if (scrollContainerRef) {
      scrollContainerRef.current = node;
    }
  }

  function handleScroll(event: React.UIEvent<HTMLDivElement>) {
    if (!onScrollProgress) return;
    const element = event.currentTarget;
    const distance = element.scrollHeight - element.clientHeight;
    const progress = distance > 0 ? Math.max(0, Math.min(1, element.scrollTop / distance)) : 0;
    onScrollProgress(progress);
  }

  function openImageDialog() {
    if (!editor || editor.isDestroyed || disabled) return;
    clearPendingInsertion();
    pendingInsertionRef.current = captureEditorInsertion(editor);
    setImageSrc("");
    setImageAlt("");
    setImageTitle("");
    setImageError("");
    setImageDialogOpen(true);
  }

  function closeImageDialog(focusEditor = false) {
    clearPendingInsertion();
    setImageDialogOpen(false);
    setImageError("");
    if (focusEditor && editor && !editor.isDestroyed) {
      editor.commands.focus();
    }
  }

  async function handleLocalImagePick(file: File | null) {
    if (!file) return;
    setImageError("");
    try {
      const dataUrl = await readLocalImageAsDataUrl(file);
      setImageSrc(dataUrl);
      if (!imageAlt.trim()) {
        setImageAlt(
          file.name
            .replace(/\.[^.]+$/, "")
            .replace(/[-_]+/g, " ")
            .trim(),
        );
      }
    } catch (cause) {
      setImageError(cause instanceof Error ? cause.message : "Could not read that image file.");
    }
  }

  function submitInsertImage() {
    if (!editor || editor.isDestroyed || disabled) return;
    const trimmedSrc = imageSrc.trim();
    if (!isSafeMarkdownImageSrc(trimmedSrc)) {
      setImageError("Enter a valid https://, http://, /path, ./path, or local image file.");
      return;
    }
    const node = {
      type: "markdownImage",
      attrs: {
        src: trimmedSrc,
        alt: imageAlt.trim(),
        title: imageTitle.trim() || null,
      },
    };
    const insertion = pendingInsertionRef.current;
    pendingInsertionRef.current = null;
    const inserted = insertion ? insertion.insert(node) : editor.chain().focus().insertContent(node).run();
    if (!inserted) {
      setImageError("Could not insert the image at this position. Try selecting a paragraph first.");
      return;
    }
    setImageDialogOpen(false);
    setImageError("");
    editor.commands.focus();
  }

  function openMathDialog() {
    if (!editor || editor.isDestroyed || disabled) return;
    clearPendingInsertion();
    pendingInsertionRef.current = captureEditorInsertion(editor);
    setMathDraft("");
    setMathError("");
    setMathDialogOpen(true);
  }

  function closeMathDialog(focusEditor = false) {
    clearPendingInsertion();
    setMathDialogOpen(false);
    setMathError("");
    if (focusEditor && editor && !editor.isDestroyed) {
      editor.commands.focus();
    }
  }

  function submitInsertMath() {
    if (!editor || editor.isDestroyed || disabled) return;
    const trimmed = mathDraft.trim();
    if (!trimmed) {
      setMathError("Enter a math formula to insert.");
      return;
    }
    const node = { type: "blockMath", attrs: { latex: trimmed } };
    const insertion = pendingInsertionRef.current;
    pendingInsertionRef.current = null;
    const inserted = insertion ? insertion.insert(node) : editor.chain().focus().insertContent(node).run();
    if (!inserted) {
      setMathError("Could not insert the math block at this position. Try selecting a paragraph first.");
      return;
    }
    setMathDialogOpen(false);
    setMathError("");
    editor.commands.focus();
  }

  const mathPreview = mathDialogOpen && mathDraft.trim() ? renderMath(mathDraft.trim(), true) : null;
  const placeholderStyle = { "--md-placeholder": JSON.stringify(placeholder) } as CSSProperties;

  return (
    <TooltipProvider>
      <div className={styles.richWorkspace} data-rich-editor-workspace="true">
        <div className={styles.richCanvas}>
          <div className={styles.richToolbarBar}>
            {toolbarLeading ? (
              <div className="flex shrink-0 items-center gap-2">
                {toolbarLeading}
                <span aria-hidden="true" className="h-4 w-px bg-border" />
              </div>
            ) : null}
            <div className={`${styles.richToolbarInner}${compact ? ` ${styles.richToolbarInnerCompact}` : ""}`}>
              <RichFormattingToolbar
                editor={editor}
                disabled={disabled}
                includeH1
                ariaLabel="Markdown formatting"
                onInsertImage={openImageDialog}
                onInsertMathBlock={openMathDialog}
              />
            </div>
          </div>

          <div
            ref={handleAttachScroll}
            className={styles.richScroll}
            data-rich-editor-scroll="true"
            onScroll={handleScroll}
          >
            <div className={`${styles.richDocument}${compact ? ` ${styles.richDocumentCompact}` : ""}`}>
              <div
                className={`${richStyles.editorBody} ${styles.editorBody}${compact ? ` ${styles.editorBodyCompact}` : ""}`}
                data-empty={Boolean(isEmpty)}
                style={placeholderStyle}
              >
                <EditorContent editor={editor} />
              </div>
              <RichSelectionToolbar
                editor={editor}
                disabled={disabled}
                includeH1
                pluginKey={`richSelection-${instanceId}`}
              />
              <RichBlockControls
                editor={editor}
                disabled={disabled}
                includeH1
                onInsertImage={openImageDialog}
                onInsertMathBlock={openMathDialog}
              />
              <RichTableControls editor={editor} disabled={disabled} />
            </div>
          </div>
        </div>

        {showOutline && (
          <div className={styles.richOutline}>
            <RichArticleOutline
              editor={editor}
              headingLevels={[1, 2, 3]}
              scrollContainer={scrollElement}
              label="Outline"
            />
          </div>
        )}
      </div>

      <AlertDialog
        open={imageDialogOpen}
        onOpenChange={(open) => {
          if (!open) closeImageDialog(false);
        }}
      >
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Insert image</AlertDialogTitle>
            <AlertDialogDescription>
              Paste an image URL or pick a local PNG, JPEG, WebP, GIF, or AVIF image to embed in Markdown.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={`${instanceId}-img-src`} className="text-xs">
                Image URL
              </Label>
              <input
                ref={imageFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                className="sr-only"
                aria-label="Choose local image file"
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null;
                  event.target.value = "";
                  void handleLocalImagePick(file);
                }}
              />
              <Button type="button" size="xs" variant="outline" onClick={() => imageFileInputRef.current?.click()}>
                <Upload aria-hidden="true" />
                Choose local file
              </Button>
            </div>
            <Input
              id={`${instanceId}-img-src`}
              size="sm"
              value={imageSrc}
              placeholder="https://example.com/diagram.png"
              aria-invalid={Boolean(imageError)}
              aria-describedby={imageError ? `${instanceId}-img-error` : undefined}
              onChange={(event) => {
                setImageSrc(event.target.value);
                setImageError("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  submitInsertImage();
                }
              }}
            />
            <div className="space-y-1.5">
              <Label htmlFor={`${instanceId}-img-alt`} className="text-xs">
                Alt text <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id={`${instanceId}-img-alt`}
                size="sm"
                value={imageAlt}
                placeholder="Describe what the image shows"
                onChange={(event) => setImageAlt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    submitInsertImage();
                  }
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${instanceId}-img-title`} className="text-xs">
                Caption title <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id={`${instanceId}-img-title`}
                size="sm"
                value={imageTitle}
                placeholder="Optional image title"
                onChange={(event) => setImageTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    submitInsertImage();
                  }
                }}
              />
            </div>
            {imageError && (
              <p id={`${instanceId}-img-error`} role="alert" className="text-xs text-destructive">
                {imageError}
              </p>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm" onClick={() => closeImageDialog(true)}>
              Cancel
            </AlertDialogCancel>
            <Button type="button" size="sm" onClick={submitInsertImage}>
              Insert image
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={mathDialogOpen}
        onOpenChange={(open) => {
          if (!open) closeMathDialog(false);
        }}
      >
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Insert math block</AlertDialogTitle>
            <AlertDialogDescription>
              Write a display equation using LaTeX math notation. It will save as a standard $$ block in Markdown.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${instanceId}-math-input`} className="text-xs">
                Formula
              </Label>
              <Textarea
                id={`${instanceId}-math-input`}
                rows={4}
                maxLength={MAX_MATH_LENGTH}
                className="font-mono text-sm"
                value={mathDraft}
                placeholder="E = mc^2"
                aria-invalid={Boolean(mathError)}
                aria-describedby={mathError ? `${instanceId}-math-error` : undefined}
                onChange={(event) => {
                  setMathDraft(event.target.value);
                  setMathError("");
                }}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                    event.preventDefault();
                    submitInsertMath();
                  }
                }}
              />
            </div>
            {mathPreview && (
              <div className="overflow-x-auto rounded-lg border border-border bg-muted/40 p-3 text-center">
                <span
                  className={mathPreview.error ? "font-mono text-xs text-destructive" : ""}
                  dangerouslySetInnerHTML={{ __html: mathPreview.html }}
                />
              </div>
            )}
            {mathError && (
              <p id={`${instanceId}-math-error`} role="alert" className="text-xs text-destructive">
                {mathError}
              </p>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm" onClick={() => closeMathDialog(true)}>
              Cancel
            </AlertDialogCancel>
            <Button type="button" size="sm" onClick={submitInsertMath}>
              Insert formula
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  );
}

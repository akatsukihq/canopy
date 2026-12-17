"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { posToDOMRect, type Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import {
  Bold,
  ChevronDown,
  CodeXml,
  Italic,
  Link2,
  List,
  ListOrdered,
  MoreHorizontal,
  Quote,
  Strikethrough,
  Underline,
} from "lucide-react";
import { Button, Popover, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/index.tsx";
import { RichLinkForm } from "./RichLinkForm";
import { RichHeadingMenuItems } from "./RichHeadingMenuItems";
import { RichColorPalette, RICH_HIGHLIGHT_COLORS } from "./RichColorPalette";
import styles from "./RichSelectionToolbar.module.css";

export type RichSelectionOverrideView = {
  content: ReactNode;
  role?: string;
  ariaLabel: string;
  className?: string;
  placement?: "top" | "bottom";
  virtualRange?: { from: number; to: number } | null;
  onEscape?: () => void;
  onOutsideDismiss?: () => void;
};

export type RichSelectionToolbarProps = {
  editor: Editor | null;
  disabled?: boolean;
  includeH1?: boolean;
  pluginKey?: string;
  /** Optional leading slot (for example, an AI improve menu). A separator renders after it when present. */
  extraSlot?: ReactNode;
  /** Optional full-surface override rendered inside the BubbleMenu while active. */
  overrideView?: RichSelectionOverrideView | null;
  /** Extra CSS selector considered inside the toolbar for focus/outside-dismiss checks. */
  portalMenuSelector?: string;
  /** Notified when selection updates while not in overrideView. */
  onSelectionReset?: () => void;
  /** Optional ref to access the underlying BubbleMenu DOM container. */
  toolbarRef?: RefObject<HTMLDivElement | null>;
  /** Set true to dismiss and re-hide the bubble (increment counter to trigger). */
  dismissSignal?: number;
};

export function selectedRichText(editor: Editor): string {
  const { selection, doc } = editor.state;
  if (!(selection instanceof TextSelection) || selection.empty) return "";
  let protectedContent = false;
  doc.nodesBetween(selection.from, selection.to, (node) => {
    if (node.isAtom && !node.isText && node.type.name !== "hardBreak") protectedContent = true;
  });
  const cellAt = (position: typeof selection.$from) => {
    for (let depth = position.depth; depth > 0; depth--) {
      if (["tableCell", "tableHeader"].includes(position.node(depth).type.name)) return position.before(depth);
    }
    return null;
  };
  if (protectedContent || cellAt(selection.$from) !== cellAt(selection.$to)) return "";
  return doc.textBetween(selection.from, selection.to, "\n").trim();
}

export function RichSelectionToolbar({
  editor,
  disabled = false,
  includeH1 = false,
  pluginKey = "richSelection",
  extraSlot,
  overrideView = null,
  portalMenuSelector,
  onSelectionReset,
  toolbarRef,
  dismissSignal = 0,
}: RichSelectionToolbarProps) {
  const internalRef = useRef<HTMLDivElement>(null);
  const toolbar = toolbarRef ?? internalRef;
  const dismissed = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const overrideRef = useRef(overrideView);
  overrideRef.current = overrideView;
  const onSelectionResetRef = useRef(onSelectionReset);
  onSelectionResetRef.current = onSelectionReset;
  const lastDismissSignal = useRef(dismissSignal);

  useEffect(() => {
    if (dismissSignal !== lastDismissSignal.current) {
      lastDismissSignal.current = dismissSignal;
      dismissed.current = true;
      setOpen(null);
      if (editor && !editor.isDestroyed) {
        editor.view.dispatch(editor.state.tr.setMeta(pluginKey, "hide"));
      }
    }
  }, [dismissSignal, editor, pluginKey]);

  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      linkAtCursor: !!current && current.state.selection.empty && current.isActive("link"),
      cursor: current?.state.selection.from,
      bold: current?.isActive("bold"),
      italic: current?.isActive("italic"),
      underline: current?.isActive("underline"),
      heading: current?.isActive("heading") ? Number(current.getAttributes("heading").level) : null,
      highlight: current?.isActive("highlight")
        ? String(current.getAttributes("highlight").color ?? RICH_HIGHLIGHT_COLORS[4][1])
        : null,
    }),
  });

  const options = useMemo(
    () => ({
      strategy: "fixed" as const,
      placement: "top" as const,
      offset: 8,
      flip: { padding: 12 },
      shift: { padding: 12 },
      scrollTarget:
        editor?.view.dom.closest<HTMLElement>("[data-rich-editor-scroll], [data-blog-editor-scroll]") ?? undefined,
    }),
    [editor],
  );

  const shouldShow = useCallback(
    ({ editor: current, element }: { editor: Editor; element: HTMLElement }) =>
      !disabled &&
      !dismissed.current &&
      current.isEditable &&
      (!!overrideView ||
        ((!!selectedRichText(current) || (current.state.selection.empty && current.isActive("link"))) &&
          (current.view.hasFocus() ||
            element.contains(document.activeElement) ||
            Boolean(portalMenuSelector && document.activeElement?.closest(portalMenuSelector))))),
    [disabled, overrideView, portalMenuSelector],
  );

  useEffect(() => {
    if (!editor) return;
    const editorElement = editor.view.dom;
    const reset = () => {
      if (overrideRef.current) {
        onSelectionResetRef.current?.();
        return;
      }
      dismissed.current = false;
      setOpen(null);
      onSelectionResetRef.current?.();
    };
    const enterToolbar = (event: KeyboardEvent) => {
      if (
        event.altKey &&
        event.key === "F10" &&
        !disabled &&
        editor.isEditable &&
        (selectedRichText(editor) || editor.isActive("link"))
      ) {
        event.preventDefault();
        dismissed.current = false;
        editor.view.dispatch(editor.state.tr.setMeta(pluginKey, "show"));
        toolbar.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
    };
    const dismissOutside = (event: Event) => {
      if (
        !(event.target instanceof Node) ||
        (portalMenuSelector && event.target instanceof Element && Boolean(event.target.closest(portalMenuSelector))) ||
        editorElement.contains(event.target) ||
        toolbar.current?.contains(event.target)
      )
        return;
      if (overrideRef.current) {
        overrideRef.current.onOutsideDismiss?.();
        return;
      }
      setOpen(null);
      editor.view.dispatch(editor.state.tr.setMeta(pluginKey, "hide"));
    };
    editor.on("selectionUpdate", reset);
    editorElement.addEventListener("keydown", enterToolbar);
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("focusin", dismissOutside);
    return () => {
      editor.off("selectionUpdate", reset);
      editorElement.removeEventListener("keydown", enterToolbar);
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("focusin", dismissOutside);
    };
  }, [editor, disabled, pluginKey, portalMenuSelector, toolbar]);

  if (!editor || disabled) return null;
  const currentEditor = editor;

  function run(action: () => void) {
    if (currentEditor.isDestroyed || !currentEditor.isEditable || !selectedRichText(currentEditor)) return;
    setOpen(null);
    action();
  }

  function control(label: string, icon: ReactNode, action: () => void, active?: boolean) {
    return (
      <Tooltip key={label}>
        <TooltipTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={label}
            aria-pressed={active}
            disabled={!!overrideView}
            tabIndex={-1}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => run(action)}
          >
            {icon}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    );
  }

  function menu(id: string, label: string, trigger: ReactNode, content: ReactNode, className?: string) {
    return (
      <Popover.Root
        open={open === id}
        onOpenChange={(value) => {
          setOpen(value ? id : null);
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <Popover.Trigger asChild>
              <Button
                size={id === "link" || id === "more" ? "icon-sm" : "sm"}
                variant="ghost"
                aria-label={label}
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
              >
                {trigger}
              </Button>
            </Popover.Trigger>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
        <Popover.Content
          align="start"
          sideOffset={8}
          collisionPadding={12}
          aria-label={label}
          className={`${styles.menu} ${className ?? ""}`}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            event.stopPropagation();
            if (overrideRef.current) {
              event.preventDefault();
              overrideRef.current.onEscape?.();
            } else {
              requestAnimationFrame(() =>
                toolbar.current?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.focus(),
              );
            }
          }}
        >
          {content}
        </Popover.Content>
      </Popover.Root>
    );
  }

  const item = (label: string, action: () => void, icon?: ReactNode) => (
    <Button key={label} size="sm" variant="ghost" onClick={() => run(action)}>
      {icon}
      {label}
    </Button>
  );

  const placement = overrideView?.placement ?? "top";

  return (
    <TooltipProvider>
      <BubbleMenu
        editor={editor}
        ref={toolbar}
        pluginKey={pluginKey}
        updateDelay={100}
        appendTo={() => document.body}
        options={placement === "bottom" ? { ...options, placement: "bottom" } : options}
        getReferencedVirtualElement={() => {
          const range = overrideRef.current?.virtualRange ?? null;
          return range ? { getBoundingClientRect: () => posToDOMRect(currentEditor.view, range.from, range.to) } : null;
        }}
        shouldShow={shouldShow}
        className={overrideView?.className ? `${styles.toolbar} ${overrideView.className}` : styles.toolbar}
        role={overrideView ? (overrideView.role ?? "dialog") : state?.linkAtCursor ? "dialog" : "toolbar"}
        aria-label={
          overrideView ? overrideView.ariaLabel : state?.linkAtCursor ? "Edit link" : "Selected text formatting"
        }
        aria-keyshortcuts="Alt+F10"
        onKeyDown={(event) => {
          const key = (event.nativeEvent as KeyboardEvent).key;
          if (overrideView) {
            if (key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              overrideView.onEscape?.();
            }
            return;
          }
          if ((event.target as HTMLElement).closest("[data-radix-popper-content-wrapper]")) return;
          if (key === "Escape") {
            event.preventDefault();
            dismissed.current = true;
            currentEditor.view.focus();
            currentEditor.view.dispatch(currentEditor.state.tr.setMeta(pluginKey, "hide"));
            return;
          }
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
          const buttons = Array.from(toolbar.current?.querySelectorAll<HTMLButtonElement>(":scope > button") ?? []);
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          if (index < 0) return;
          event.preventDefault();
          const next =
            key === "Home"
              ? 0
              : key === "End"
                ? buttons.length - 1
                : (index + (key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
          buttons.forEach((button, i) => {
            button.tabIndex = i === next ? 0 : -1;
          });
          buttons[next]?.focus();
        }}
      >
        {overrideView ? (
          overrideView.content
        ) : state?.linkAtCursor ? (
          <div className={styles.link}>
            <RichLinkForm
              key={state.cursor}
              editor={currentEditor}
              onClose={() => {
                dismissed.current = true;
                currentEditor.view.dispatch(currentEditor.state.tr.setMeta(pluginKey, "hide"));
              }}
            />
          </div>
        ) : (
          <>
            {extraSlot && (
              <>
                {extraSlot}
                <span className={styles.separator} aria-hidden="true" />
              </>
            )}
            {menu(
              "style",
              "Text style",
              <>
                <ChevronDown aria-hidden="true" />
                {state?.heading ? `H${state.heading}` : "Text"}
              </>,
              <RichHeadingMenuItems editor={currentEditor} includeH1={includeH1} />,
              styles.headingMenu,
            )}
            {control(
              "Bold",
              <Bold aria-hidden="true" />,
              () => currentEditor.chain().focus().toggleBold().run(),
              state?.bold,
            )}
            {control(
              "Italic",
              <Italic aria-hidden="true" />,
              () => currentEditor.chain().focus().toggleItalic().run(),
              state?.italic,
            )}
            {control(
              "Underline",
              <Underline aria-hidden="true" />,
              () => currentEditor.chain().focus().toggleUnderline().run(),
              state?.underline,
            )}
            {menu(
              "link",
              "Insert or edit link",
              <Link2 aria-hidden="true" />,
              <RichLinkForm editor={currentEditor} onClose={() => setOpen(null)} />,
              styles.link,
            )}
            {menu(
              "more",
              "More formatting",
              <MoreHorizontal aria-hidden="true" />,
              <>
                {item(
                  "Strikethrough",
                  () => currentEditor.chain().focus().toggleStrike().run(),
                  <Strikethrough aria-hidden="true" />,
                )}
                {item(
                  "Inline code",
                  () => currentEditor.chain().focus().toggleCode().run(),
                  <CodeXml aria-hidden="true" />,
                )}
                {item(
                  "Bullet list",
                  () => currentEditor.chain().focus().toggleBulletList().run(),
                  <List aria-hidden="true" />,
                )}
                {item(
                  "Numbered list",
                  () => currentEditor.chain().focus().toggleOrderedList().run(),
                  <ListOrdered aria-hidden="true" />,
                )}
                {item(
                  "Quote",
                  () => currentEditor.chain().focus().toggleBlockquote().run(),
                  <Quote aria-hidden="true" />,
                )}
                <span className="px-3 py-2 text-xs font-semibold">Highlight color</span>
                <div className="px-3 pb-2">
                  <RichColorPalette
                    label="Highlight"
                    value={state?.highlight}
                    colors={RICH_HIGHLIGHT_COLORS}
                    onChange={(color) =>
                      run(() =>
                        color
                          ? currentEditor.chain().focus().setMark("highlight", { color }).run()
                          : currentEditor.chain().focus().unsetMark("highlight").run(),
                      )
                    }
                  />
                </div>
              </>,
            )}
          </>
        )}
      </BubbleMenu>
    </TooltipProvider>
  );
}
